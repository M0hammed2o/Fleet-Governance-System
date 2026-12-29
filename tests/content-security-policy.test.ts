import { describe, it, expect } from "vitest";
import nextConfig from "../next.config";
import { R2CompatibleStorageProvider } from "@/lib/storage/r2-compatible-provider";

async function directive(name: string) {
  const headers = (await nextConfig.headers!())[0]!.headers;
  const policy = headers.find((h) => h.key === "Content-Security-Policy")!.value;
  return policy.split("; ").find((d) => d.startsWith(`${name} `))!.split(" ").slice(1);
}

/** Hosted evidence is read straight from R2. Local storage is same-origin, so only this test notices a gap. */
describe("content security policy", () => {
  it("lets pages display private media from the configured R2 bucket, and nothing broader", async () => {
    const provider = new R2CompatibleStorageProvider({ accountId: "acct", accessKeyId: "k", secretAccessKey: "s", bucketName: "evidence" });
    const host = new URL(await provider.getSignedReadUrl("tenant/a.jpg", 60)).hostname;
    for (const name of ["img-src", "media-src", "frame-src"]) {
      const sources = await directive(name);
      expect(sources).toContain("https://*.r2.cloudflarestorage.com");
      expect(sources).not.toContain("https:");
      expect(sources).not.toContain("*");
    }
    expect(host.endsWith(".r2.cloudflarestorage.com")).toBe(true);
    expect(await directive("script-src")).not.toContain("https://*.r2.cloudflarestorage.com");
  });
});
