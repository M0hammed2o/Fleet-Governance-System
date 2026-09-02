import { NextResponse } from "next/server";
import { apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { verifyResourceAccess } from "@/lib/storage/signed-url";
import { LocalFilesystemStorageProvider } from "@/lib/storage/local-filesystem-provider";
import { classifyContentType, maxBytesForKind, MAX_VIDEO_BYTES } from "@/lib/storage/media-categories";

// Needs real filesystem access — Node runtime, not edge.
export const runtime = "nodejs";

const localProvider = new LocalFilesystemStorageProvider();

/**
 * Reads the request body in chunks, aborting the moment the running total
 * exceeds `maxBytes` — never buffers more than one over-limit chunk beyond
 * the cap, unlike `request.arrayBuffer()` which reads the entire declared
 * (or actual) body length before any check can run.
 */
async function readBodyWithLimit(request: Request, maxBytes: number): Promise<Buffer> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new ApiError(413, "The uploaded file exceeds the maximum allowed size.");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

/**
 * The local-dev analogue of a real object-storage vendor's presigned PUT
 * target (Phase 8B) — only reachable via an upload-purpose signed
 * `key`/`expires`/`sig` triple minted by `POST /api/media/presigned-upload`
 * (`purpose: "upload"`, distinct from a read token — see
 * lib/storage/signed-url.ts). Deliberately does **not** require an
 * authenticated session: a real S3/R2 presigned URL doesn't check this
 * app's session cookie either — possession of a validly-signed URL is the
 * authorization, and that URL was only ever minted after an already-checked
 * `mediaAsset:CREATE` permission at initiate time. `confirmPresignedUpload()`
 * verifies the object server-side afterward; nothing here is trusted on its
 * own until that confirmation step runs.
 */
export async function PUT(request: Request) {
  try {
    const url = new URL(request.url);
    const keyEncoded = url.searchParams.get("key");
    const expiresParam = url.searchParams.get("expires");
    const signature = url.searchParams.get("sig");
    if (!keyEncoded || !expiresParam || !signature) {
      throw new ApiError(400, "Missing signed URL parameters (key, expires, sig are all required).");
    }
    const expiresAt = Number(expiresParam);
    if (!Number.isFinite(expiresAt)) throw new ApiError(400, "Malformed expires parameter");

    let storageKey: string;
    try {
      storageKey = Buffer.from(keyEncoded, "base64url").toString("utf8");
    } catch {
      throw new ApiError(400, "Malformed key parameter");
    }

    const verification = verifyResourceAccess(storageKey, expiresAt, signature, "upload");
    if (!verification.valid) {
      throw new ApiError(verification.reason === "expired" ? 410 : 403, verification.reason === "expired" ? "This upload URL has expired." : "This upload URL is invalid.");
    }

    const contentType = request.headers.get("content-type") || "application/octet-stream";
    // Content-Length is client-supplied and not trustworthy on its own (a
    // client can under-declare it, or omit it, while still streaming an
    // arbitrarily large body) — it's only a fast-path rejection. The real
    // enforcement is the streaming byte-count below, which aborts as soon
    // as the cap is crossed instead of buffering the whole body into
    // memory first: confirmPresignedUpload() re-validates size afterward,
    // but that only runs *after* bytes already landed on disk, which is
    // itself the resource-exhaustion window this closes.
    const kind = classifyContentType(contentType);
    const maxBytes = kind ? maxBytesForKind(kind) : MAX_VIDEO_BYTES;
    const declaredLength = Number(request.headers.get("content-length"));
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      throw new ApiError(413, "The uploaded file exceeds the maximum allowed size.");
    }

    const data = await readBodyWithLimit(request, maxBytes);
    if (data.byteLength === 0) throw new ApiError(400, "The uploaded file is empty.");

    await localProvider.writeObject(storageKey, data, contentType);

    return NextResponse.json({ ok: true }, { status: 200 });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
