"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { humanizeStatus } from "@/lib/format/status-labels";

type GateEventStatus =
  | "EXPECTED"
  | "INSPECTION_STARTED"
  | "IDENTITY_PENDING"
  | "IDENTITY_VERIFIED"
  | "VEHICLE_CHECKS_IN_PROGRESS"
  | "EXCEPTION_RAISED"
  | "SUPERVISOR_REVIEW"
  | "CLEARED"
  | "DENIED"
  | "CANCELLED"
  | "COMPLETED";

const STATUS_LABEL: Record<GateEventStatus, string> = {
  EXPECTED: "Expected",
  INSPECTION_STARTED: "Inspection started",
  IDENTITY_PENDING: "Identity check pending",
  IDENTITY_VERIFIED: "Identity verified",
  VEHICLE_CHECKS_IN_PROGRESS: "Vehicle checks in progress",
  EXCEPTION_RAISED: "Exception raised",
  SUPERVISOR_REVIEW: "Awaiting supervisor review",
  CLEARED: "Cleared",
  DENIED: "Denied",
  CANCELLED: "Cancelled",
  COMPLETED: "Completed",
};

const STATUS_STYLE: Record<GateEventStatus, string> = {
  EXPECTED: "text-ink-2",
  INSPECTION_STARTED: "text-ink-2",
  IDENTITY_PENDING: "text-warn-dark",
  IDENTITY_VERIFIED: "text-ink-2",
  VEHICLE_CHECKS_IN_PROGRESS: "text-ink-2",
  EXCEPTION_RAISED: "text-crit-dark",
  SUPERVISOR_REVIEW: "text-warn-dark",
  CLEARED: "text-ok-dark",
  DENIED: "text-crit-dark",
  CANCELLED: "text-ink-3",
  COMPLETED: "text-ok-dark",
};

const STATUS_FILTERS: Array<GateEventStatus | "ALL"> = [
  "ALL", "EXPECTED", "INSPECTION_STARTED", "IDENTITY_PENDING", "IDENTITY_VERIFIED",
  "VEHICLE_CHECKS_IN_PROGRESS", "EXCEPTION_RAISED", "SUPERVISOR_REVIEW", "CLEARED", "DENIED", "CANCELLED", "COMPLETED",
];

interface GateEventRow {
  id: string;
  status: GateEventStatus;
  direction: "ENTRY" | "EXIT";
  createdAt: string;
  vehicle: { registrationNumber: string };
  driver: { name: string };
  gate: { name: string };
  movementAuthorisation: { referenceCode: string };
}

export default function GateEventsPage() {
  const [events, setEvents] = useState<GateEventRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<GateEventStatus | "ALL">("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = new URL("/api/gate/gate-events", window.location.origin);
      if (statusFilter !== "ALL") url.searchParams.set("status", statusFilter);
      url.searchParams.set("page", String(page));
      const res = await fetch(url.toString());
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load gate events");
      setEvents(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, page]);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <main className="mx-auto w-full max-w-[1520px] px-6 pb-10 max-sm:px-3">
      <div className="space-y-5">
        <div>
          <h1 className="text-[30px] font-bold tracking-tight text-ink">Gate events</h1>
          <p className="text-[13px] text-ink-2">Every vehicle entry/exit processed at a gate, most recent first.</p>
        </div>

        <section className="rounded-panel border border-line bg-panel p-5 shadow-e1">
          <div className="mb-4 flex items-center justify-between">
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as GateEventStatus | "ALL");
              }}
              className="h-[40px] rounded-control border border-line-strong bg-panel px-3 text-[13px] text-ink"
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>{s === "ALL" ? "All statuses" : STATUS_LABEL[s]}</option>
              ))}
            </select>
            <span className="text-sm text-ink-3">{total} total</span>
          </div>

          {error && <p role="alert" className="mb-3 rounded-control bg-crit-tint px-3 py-2 text-sm text-crit-dark">{error}</p>}
          {loading && <p className="text-sm text-ink-3">Loading…</p>}
          {!loading && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-line text-xs text-ink-3">
                    <th className="pb-2">Movement</th>
                    <th className="pb-2">Vehicle</th>
                    <th className="pb-2">Driver</th>
                    <th className="pb-2">Gate</th>
                    <th className="pb-2">Direction</th>
                    <th className="pb-2">Status</th>
                    <th className="pb-2">When</th>
                  </tr>
                </thead>
                <tbody>
                  {events.map((event) => (
                    <tr key={event.id} className="border-b border-line-soft">
                      <td className="py-2">
                        <Link href={`/gate/events/${event.id}`} className="font-mono text-xs font-semibold text-accent hover:underline">
                          {event.movementAuthorisation?.referenceCode ?? "—"}
                        </Link>
                      </td>
                      <td className="py-2">{event.vehicle?.registrationNumber ?? "—"}</td>
                      <td className="py-2">{event.driver?.name ?? "—"}</td>
                      <td className="py-2">{event.gate?.name ?? "—"}</td>
                      <td className="py-2">{humanizeStatus(event.direction)}</td>
                      <td className="py-2">
                        <span className={STATUS_STYLE[event.status]}>{STATUS_LABEL[event.status] ?? event.status}</span>
                      </td>
                      <td className="py-2 text-xs text-ink-3">{new Date(event.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                  {events.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-ink-3">
                        No gate events yet — they appear here once a vehicle is checked in at a gate.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}

          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between text-sm">
              <button
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="h-[36px] rounded-control border border-line-strong px-3 font-semibold disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-ink-3">
                Page {page} of {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="h-[36px] rounded-control border border-line-strong px-3 font-semibold disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
