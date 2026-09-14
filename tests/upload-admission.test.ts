import { describe, it, expect } from "vitest";
import {
  readUploadForm,
  createUploadSlotLimiter,
  uploadAdmissionRejection,
  UploadRequestTooLargeError,
  UploadCapacityExceededError,
  MAX_UPLOAD_REQUEST_BYTES,
} from "@/lib/media/upload-admission";

function multipartBody(fileBytes: number) {
  const boundary = "----fleet-test-boundary";
  const head = `--${boundary}\r\nContent-Disposition: form-data; name="ownerId"\r\n\r\nowner-1\r\n--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`;
  const tail = `\r\n--${boundary}--\r\n`;
  const body = Buffer.concat([Buffer.from(head), Buffer.alloc(fileBytes, 1), Buffer.from(tail)]);
  return { body, contentType: `multipart/form-data; boundary=${boundary}` };
}

/** A body delivered in chunks with no Content-Length, like a chunked request behind an HTTP/2 proxy. Tracks how much was pulled. */
function chunkedRequest(totalBytes: number, chunkBytes: number, contentType = "multipart/form-data; boundary=x", extraHeaders: Record<string, string> = {}) {
  let sent = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= totalBytes) return controller.close();
      const size = Math.min(chunkBytes, totalBytes - sent);
      sent += size;
      controller.enqueue(new Uint8Array(size));
    },
    cancel() {
      cancelled = true;
    },
  }, { highWaterMark: 0 }); // pull only when the reader asks, so `sent` measures what was actually read
  // Only headers and body are used by readUploadForm; a plain object avoids fetch's own body handling.
  const request = { headers: new Headers({ "content-type": contentType, ...extraHeaders }), body: stream } as unknown as Request;
  return { request, pulled: () => sent, wasCancelled: () => cancelled };
}

describe("upload admission — bounded request bodies", () => {
  it("parses a normal multipart upload and needs no slot for image-sized bodies", async () => {
    const limiter = createUploadSlotLimiter(1);
    const { body, contentType } = multipartBody(2048);
    const request = new Request("http://localhost/x", { method: "POST", body, headers: { "content-type": contentType, "content-length": String(body.byteLength) } });
    const { form, release } = await readUploadForm(request, { limiter });
    expect(form?.get("ownerId")).toBe("owner-1");
    expect((form?.get("file") as File).size).toBe(2048);
    expect(limiter.inUse()).toBe(0);
    release();
  });

  it("refuses a declared body over the limit before reading any of it", async () => {
    const { request, pulled } = chunkedRequest(64, 64, "multipart/form-data; boundary=x", { "content-length": String(MAX_UPLOAD_REQUEST_BYTES + 1) });
    await expect(readUploadForm(request)).rejects.toBeInstanceOf(UploadRequestTooLargeError);
    expect(pulled()).toBe(0);
  });

  it("stops reading a chunked body with no Content-Length as soon as it passes the limit", async () => {
    const { request, pulled, wasCancelled } = chunkedRequest(10_000, 1_000);
    await expect(readUploadForm(request, { maxBytes: 2_500, largeThresholdBytes: 1_000_000 })).rejects.toBeInstanceOf(UploadRequestTooLargeError);
    expect(pulled()).toBeLessThanOrEqual(4_000);
    expect(wasCancelled()).toBe(true);
  });

  it("limits concurrent large bodies and frees the slot on release or failure", async () => {
    const limiter = createUploadSlotLimiter(1);
    const limits = { maxBytes: 10_000, largeThresholdBytes: 1_000, limiter };
    const first = await readUploadForm(chunkedRequest(2_000, 500).request, limits);
    expect(limiter.inUse()).toBe(1);
    await expect(readUploadForm(chunkedRequest(2_000, 500).request, limits)).rejects.toBeInstanceOf(UploadCapacityExceededError);
    expect(limiter.inUse()).toBe(1);

    first.release();
    first.release(); // idempotent
    expect(limiter.inUse()).toBe(0);

    await expect(readUploadForm(chunkedRequest(20_000, 5_000).request, limits)).rejects.toBeInstanceOf(UploadRequestTooLargeError);
    expect(limiter.inUse()).toBe(0);
  });

  it("small bodies are never refused for capacity", async () => {
    const limiter = createUploadSlotLimiter(0);
    const { form } = await readUploadForm(chunkedRequest(500, 100).request, { maxBytes: 10_000, largeThresholdBytes: 1_000, limiter });
    expect(form).toBeNull(); // not valid multipart, but admitted
  });

  it("maps admission failures to 413 and 503 with Retry-After, and ignores other errors", () => {
    expect(uploadAdmissionRejection(new UploadRequestTooLargeError(10))?.status).toBe(413);
    expect(uploadAdmissionRejection(new UploadCapacityExceededError(30))).toMatchObject({ status: 503, retryAfterSeconds: 30 });
    expect(uploadAdmissionRejection(new Error("other"))).toBeNull();
  });
});
