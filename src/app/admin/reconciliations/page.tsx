"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Card, Select, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";

interface ReconciliationRow {
  id: string;
  status: string;
  kmTravelled: number | null;
  createdAt: string;
  movementAuthorisation: {
    referenceCode: string;
    vehicle: { registrationNumber: string };
    driver: { name: string };
  };
  discrepancies: { id: string; status: string; severity: string }[];
}

const STATUS_FILTERS = ["ALL", "OPEN", "RESOLVED", "NO_DISCREPANCIES"];

export default function ReconciliationsPage() {
  const [rows, setRows] = useState<ReconciliationRow[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = new URL("/api/reconciliations", window.location.origin);
      if (statusFilter !== "ALL") url.searchParams.set("status", statusFilter);
      const res = await fetch(url.toString());
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load reconciliations");
      setRows(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  return (
    <main className="min-h-screen bg-canvas p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <h1 className="text-[30px] font-semibold text-ink">Departure/return reconciliation</h1>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <Select className="w-auto" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </Select>
            <span className="text-[13px] text-ink-3">{total} total</span>
          </div>

          {error && <div role="alert" className="mb-3 rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
          {loading && <p className="text-[13px] text-ink-3">Loading…</p>}
          {!loading && (
            <Table minWidth={600}>
              <TableHead>
                <tr>
                  <TableHeaderCell>Movement</TableHeaderCell>
                  <TableHeaderCell>Vehicle</TableHeaderCell>
                  <TableHeaderCell>Driver</TableHeaderCell>
                  <TableHeaderCell>Km travelled</TableHeaderCell>
                  <TableHeaderCell>Open discrepancies</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                </tr>
              </TableHead>
              <tbody>
                {rows.map((r) => {
                  const openCount = r.discrepancies.filter((d) => d.status === "OPEN").length;
                  const highCount = r.discrepancies.filter((d) => d.status === "OPEN" && d.severity === "HIGH").length;
                  return (
                    <TableRow key={r.id}>
                      <TableCell>
                        <Link href={`/admin/reconciliations/${r.id}`} className="font-mono text-[11.5px] text-ink hover:underline">
                          {r.movementAuthorisation.referenceCode}
                        </Link>
                      </TableCell>
                      <TableCell className="font-mono text-ink-2">{r.movementAuthorisation.vehicle.registrationNumber}</TableCell>
                      <TableCell className="text-ink-2">{r.movementAuthorisation.driver.name}</TableCell>
                      <TableCell className="text-ink-2">{r.kmTravelled ?? "—"}</TableCell>
                      <TableCell>
                        {openCount > 0 ? (
                          <span className={highCount > 0 ? "font-medium text-crit-dark" : "text-warn-dark"}>
                            {openCount}{highCount > 0 ? " (high severity)" : ""}
                          </span>
                        ) : (
                          <span className="text-ink-2">0</span>
                        )}
                      </TableCell>
                      <TableCell className="text-ink-2">{humanizeStatus(r.status)}</TableCell>
                    </TableRow>
                  );
                })}
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="py-4 text-center text-[13px] text-ink-3">No reconciliations found</td>
                  </tr>
                )}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </main>
  );
}
