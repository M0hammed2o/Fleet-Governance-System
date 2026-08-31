"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

interface Notice { id: string; category: string; severity: "INFO" | "WARNING" | "HIGH" | "CRITICAL"; title: string; body: string; occurredAt: string; deepLink: string | null; read: boolean }

const SEVERITY_STYLE: Record<Notice["severity"], string> = {
  INFO: "bg-slate-100 text-slate-700",
  WARNING: "bg-amber-100 text-amber-900",
  HIGH: "bg-orange-100 text-orange-900",
  CRITICAL: "bg-red-100 text-red-900",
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
    <main className="min-h-screen bg-slate-50 px-4 py-6 text-slate-950 sm:px-6">
      <div className="mx-auto max-w-3xl space-y-4">
        <Link href="/dashboard" className="text-sm font-medium text-cyan-800 hover:underline">← Dashboard</Link>
        <header className="rounded-xl bg-slate-950 p-6 text-white">
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">Notifications</p>
          <h1 className="mt-2 text-2xl font-semibold">Your notification feed</h1>
          <p className="mt-1 text-sm text-slate-300">{unreadCount} unread. Every item here reflects a real, tenant-scoped record — nothing is simulated. External email/SMS/WhatsApp delivery is not configured for this workspace.</p>
        </header>

        {error && <div role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-sm text-red-900">{error}</div>}
        {loading && <p className="text-sm text-slate-500">Loading…</p>}
        {!loading && items.length === 0 && <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">No notifications right now.</p>}

        <ul className="space-y-2">
          {items.map((item) => (
            <li key={item.id} className={`rounded-xl border p-4 shadow-sm ${item.read ? "border-slate-200 bg-white" : "border-cyan-300 bg-cyan-50/40"}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className={`mr-2 rounded-full px-2 py-0.5 text-xs font-semibold ${SEVERITY_STYLE[item.severity]}`}>{item.severity}</span>
                  <span className="font-semibold text-slate-950">{item.title}</span>
                  <p className="mt-1 text-sm text-slate-700">{item.body}</p>
                  <time className="mt-1 block text-xs text-slate-500">{new Date(item.occurredAt).toLocaleString()}</time>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  {item.deepLink && <Link href={item.deepLink} prefetch={false} className="text-xs font-medium text-cyan-800 hover:underline">Open →</Link>}
                  {!item.read && <button onClick={() => void markRead(item.id)} className="rounded-lg border border-slate-300 px-2 py-1 text-xs font-medium hover:bg-slate-100">Mark read</button>}
                </div>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </main>
  );
}
