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
  EXPECTED: "text-slate-600",
  INSPECTION_STARTED: "text-slate-600",
  IDENTITY_PENDING: "text-amber-700",
  IDENTITY_VERIFIED: "text-slate-600",
  VEHICLE_CHECKS_IN_PROGRESS: "text-slate-600",
  EXCEPTION_RAISED: "text-red-700",
  SUPERVISOR_REVIEW: "text-amber-700",
  CLEARED: "text-emerald-700",
  DENIED: "text-red-700",
  CANCELLED: "text-slate-500",
  COMPLETED: "text-emerald-700",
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
    <main className="min-h-screen bg-slate-50 p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-lg font-semibold text-slate-900">Gate events</h1>
          <p className="mt-1 text-sm text-slate-600">Every vehicle entry/exit processed at a gate, most recent first.</p>
        </div>

        <section className="rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
          <div className="mb-4 flex items-center justify-between">
            <select
              value={statusFilter}
              onChange={(e) => {
                setPage(1);
                setStatusFilter(e.target.value as GateEventStatus | "ALL");
              }}
              className="rounded-md border border-slate-300 px-2 py-1.5 text-sm"
            >
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>{s === "ALL" ? "All statuses" : STATUS_LABEL[s]}</option>
              ))}
            </select>
            <span className="text-sm text-slate-500">{total} total</span>
          </div>

          {error && <p role="alert" className="mb-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          {loading && <p className="text-sm text-slate-500">Loading…</p>}
          {!loading && (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500">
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
                    <tr key={event.id} className="border-b border-slate-100">
                      <td className="py-2">
                        <Link href={`/gate/events/${event.id}`} className="font-mono text-xs text-slate-900 underline">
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
                      <td className="py-2 text-xs text-slate-500">{new Date(event.createdAt).toLocaleString()}</td>
                    </tr>
                  ))}
                  {events.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-4 text-center text-slate-400">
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
                className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40"
              >
                Previous
              </button>
              <span className="text-slate-500">
                Page {page} of {totalPages}
              </span>
              <button
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="rounded-md border border-slate-200 px-2 py-1 disabled:opacity-40"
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
