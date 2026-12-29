"use client";

import { useState } from "react";

/** Opens one evidence file through a short-lived signed link (the server checks permission and audits it). */
export function EvidenceLink({ mediaAssetId, label = "View evidence" }: { mediaAssetId: string; label?: string }) {
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  async function open() {
    // Opened before the request so pop-up blockers treat it as part of the click.
    const tab = window.open("", "_blank");
    setState("loading");
    try {
      const res = await fetch(`/api/media/${mediaAssetId}`);
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error();
      if (tab) {
        tab.opener = null;
        tab.location.href = new URL(data.url, window.location.origin).toString();
      } else window.location.assign(data.url);
      setState("idle");
    } catch {
      tab?.close();
      setState("failed");
    }
  }
  return (
    <button type="button" onClick={open} disabled={state === "loading"} className="whitespace-nowrap text-[12px] font-semibold text-accent hover:underline disabled:opacity-60">
      {state === "loading" ? "Opening…" : state === "failed" ? "Could not open. Retry" : label}
    </button>
  );
}
