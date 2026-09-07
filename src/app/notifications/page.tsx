"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Button, StatusBadge } from "@/components/ui";
import type { StatusKey } from "@/components/ui";

interface Notice { id: string; category: string; severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL"; title: string; body: string; occurredAt: string; deepLink: string | null; read: boolean }

const SEVERITY_KEY: Record<Notice["severity"], StatusKey> = {
  INFO: "inactive",
  WARNING: "warning",
  HIGH: "expiring",
  CRITICAL: "critical",
};

export default function NotificationsPage() {
  const [items, setItems] = useState<Notice[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/notifications");
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Failed to load notifications.");
      setItems(body.items);
      setUnreadCount(body.unreadCount);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load notifications.");
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function markRead(id: string) {
    setItems((current) => current.map((item) => item.id === id ? { ...item, read: true } : item));
    setUnreadCount((count) => Math.max(0, count - 1));
    await fetch(`/api/notifications/${encodeURIComponent(id)}/read`, { method: "POST" }).catch(() => void 0);
  }

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 text-ink sm:px-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href="/dashboard" className="text-[13px] font-semibold text-accent hover:underline">← Dashboard</Link>
        <header className="rounded-panel bg-chrome-900 p-lg text-white">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-inv-3">Notifications</p>
          <h1 className="mt-2 text-[24px] font-semibold">Your notification feed</h1>
          <p className="mt-1 text-[13px] text-ink-inv-2">{unreadCount} unread. Every item here reflects a real, tenant-scoped record — nothing is simulated. External email/SMS/WhatsApp delivery is not configured for this workspace.</p>
        </header>

        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        {loading && <p className="text-[13px] text-ink-3">Loading…</p>}
        {!loading && items.length === 0 && <p className="rounded-panel border border-line bg-panel p-lg text-[13px] text-ink-3">No notifications right now.</p>}

        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`rounded-panel border p-md shadow-e1 ${item.read ? "border-line bg-panel" : "border-accent-tint-line bg-accent-tint/40"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <StatusBadge status={SEVERITY_KEY[item.severity]} label={item.severity} className="mr-2" />
                  <span className="font-semibold text-ink">{item.title}</span>
                  <p className="mt-1 text-[13px] text-ink-2">{item.body}</p>
                  <time className="mt-1 block text-[11.5px] text-ink-3">{new Date(item.occurredAt).toLocaleString()}</time>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  {item.deepLink && <Link href={item.deepLink} prefetch={false} className="text-[11.5px] font-semibold text-accent hover:underline">Open →</Link>}
                  {!item.read && <Button variant="secondary" size="sm" onClick={() => void markRead(item.id)}>Mark read</Button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
