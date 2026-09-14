import { MAX_IMAGE_BYTES, MAX_VIDEO_BYTES } from "@/lib/storage/media-categories";

/**
 * Admission control for the application-proxied upload routes. `request.formData()` buffers the
 * whole body with no limit, so the per-kind size checks in uploadMediaAsset() ran too late to
 * protect the server: an authenticated client could make it buffer an arbitrarily large body.
 *
 * `readUploadForm` reads the body itself with a running byte count:
 *   - a declared Content-Length over the limit is refused before anything is read;
 *   - the stream is cancelled as soon as the count passes the limit, so chunked bodies with no
 *     Content-Length (common behind HTTP/2 proxies) are bounded too;
 *   - a body larger than any image or document (only video can need that) must take one of a few
 *     per-process slots; with none free the request is told to retry, instead of several large
 *     videos sitting in memory at once.
 * The slot is held until the route calls `release` (always in `finally`), because the file is still
 * in memory while it is compressed and stored.
 */

/** Room for multipart boundaries, part headers and the small metadata fields sent with the file. */
export const MULTIPART_OVERHEAD_BYTES = 1024 * 1024;
export const MAX_UPLOAD_REQUEST_BYTES = MAX_VIDEO_BYTES + MULTIPART_OVERHEAD_BYTES;
export const LARGE_UPLOAD_THRESHOLD_BYTES = MAX_IMAGE_BYTES + MULTIPART_OVERHEAD_BYTES;
export const MAX_CONCURRENT_LARGE_UPLOADS = 2;
export const LARGE_UPLOAD_RETRY_AFTER_SECONDS = 30;

export class UploadRequestTooLargeError extends Error {
  constructor(readonly limitBytes: number) {
    super(`Upload exceeds the maximum request size (${Math.round(limitBytes / (1024 * 1024))}MB).`);
    this.name = "UploadRequestTooLargeError";
  }
}

export class UploadCapacityExceededError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super("The server is already processing the maximum number of large uploads. Retry shortly.");
    this.name = "UploadCapacityExceededError";
  }
}

export interface UploadSlotLimiter {
  /** Returns a release function, or null when every slot is taken. Release is idempotent. */
  tryAcquire(): (() => void) | null;
  inUse(): number;
}

export function createUploadSlotLimiter(maxSlots: number = MAX_CONCURRENT_LARGE_UPLOADS): UploadSlotLimiter {
  let used = 0;
  return {
    tryAcquire() {
      if (used >= maxSlots) return null;
      used += 1;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        used -= 1;
      };
    },
    inUse: () => used,
  };
}

const largeUploadSlots = createUploadSlotLimiter();

export interface UploadFormLimits {
  maxBytes?: number;
  largeThresholdBytes?: number;
  limiter?: UploadSlotLimiter;
}

function declaredLength(request: Request): number | null {
  const raw = request.headers.get("content-length");
  if (raw === null || !/^\d+$/.test(raw.trim())) return null;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) ? value : null;
}

/**
 * Reads a multipart upload body within the limits. Returns `form: null` for a missing or
 * unparseable body (the route answers 400, as before). Throws UploadRequestTooLargeError or
 * UploadCapacityExceededError; any slot taken is released before throwing.
 */
export async function readUploadForm(request: Request, limits: UploadFormLimits = {}): Promise<{ form: FormData | null; release: () => void }> {
  const maxBytes = limits.maxBytes ?? MAX_UPLOAD_REQUEST_BYTES;
  const largeThreshold = limits.largeThresholdBytes ?? LARGE_UPLOAD_THRESHOLD_BYTES;
  const limiter = limits.limiter ?? largeUploadSlots;

  let release: () => void = () => {};
  let holdsSlot = false;
  const takeSlot = () => {
    const acquired = limiter.tryAcquire();
    if (!acquired) throw new UploadCapacityExceededError(LARGE_UPLOAD_RETRY_AFTER_SECONDS);
    release = acquired;
    holdsSlot = true;
  };

  const declared = declaredLength(request);
  if (declared !== null && declared > maxBytes) throw new UploadRequestTooLargeError(maxBytes);

  const reader = request.body?.getReader();
  if (!reader) return { form: null, release };

  try {
    if (declared !== null && declared > largeThreshold) takeSlot();

    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) throw new UploadRequestTooLargeError(maxBytes);
      if (total > largeThreshold && !holdsSlot) takeSlot();
      chunks.push(value);
    }

    const body = Buffer.concat(chunks);
    chunks.length = 0;
    const form = await new Response(body, { headers: { "content-type": request.headers.get("content-type") ?? "" } })
      .formData()
      .catch(() => null);
    return { form, release };
  } catch (err) {
    await reader.cancel().catch(() => {});
    release();
    throw err;
  }
}

/** Maps an admission failure to an HTTP status (413/503), or null for any other error. */
export function uploadAdmissionRejection(err: unknown): { status: number; message: string; retryAfterSeconds: number | null } | null {
  if (err instanceof UploadRequestTooLargeError) return { status: 413, message: err.message, retryAfterSeconds: null };
  if (err instanceof UploadCapacityExceededError) return { status: 503, message: err.message, retryAfterSeconds: err.retryAfterSeconds };
  return null;
}
