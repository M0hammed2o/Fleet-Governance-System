"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, StatusBadge, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";

interface VehicleRow {
  id: string;
  registrationNumber: string;
  fleetNumber: string | null;
  make: string | null;
  model: string | null;
  operationalStatus: "OPERATIONAL" | "WORKSHOP_LOCKOUT" | "SECURITY_LOCKOUT" | "DECOMMISSIONED";
}

export default function VehiclesPage() {
  const [vehicles, setVehicles] = useState<VehicleRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [registrationNumber, setRegistrationNumber] = useState("");
  const [fleetNumber, setFleetNumber] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = new URL("/api/vehicles", window.location.origin);
      if (search) url.searchParams.set("search", search);
      url.searchParams.set("page", String(page));
      const res = await fetch(url.toString());
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load vehicles");
      setVehicles(data.items);
      setTotal(data.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [search, page]);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/vehicles", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ registrationNumber, fleetNumber: fleetNumber || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create vehicle");
        return;
      }
      setRegistrationNumber("");
      setFleetNumber("");
      await load();
    } finally {
      setCreating(false);
    }
  }

  const pageSize = 25;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <main className="min-h-screen bg-canvas p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-[30px] font-semibold text-ink">Vehicle register</h1>
        <p className="text-[13px] text-ink-2">Add vehicles and search the full register. The <Link href="/admin/vehicles" className="font-semibold text-accent hover:underline">fleet view</Link> shows live status, drivers and compliance.</p>

        <Card>
          <h2 className="mb-4 text-[15px] font-semibold text-ink">Add a vehicle</h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
            <Input
              value={registrationNumber}
              onChange={(e) => setRegistrationNumber(e.target.value)}
              placeholder="Registration number"
              required
              mono
            />
            <Input
              value={fleetNumber}
              onChange={(e) => setFleetNumber(e.target.value)}
              placeholder="Fleet number (optional)"
            />
            <Button type="submit" disabled={creating} loading={creating} loadingText="Adding…">
              Add vehicle
            </Button>
          </form>
          {error && <div role="alert" className="mt-3 rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        </Card>

        <Card>
          <Input
            className="mb-4"
            value={search}
            onChange={(e) => {
              setPage(1);
              setSearch(e.target.value);
            }}
            placeholder="Search by registration, fleet number, or VIN…"
          />

          {loading && <p className="text-[13px] text-ink-3">Loading…</p>}
          {!loading && (
            <Table minWidth={480}>
              <TableHead>
                <tr>
                  <TableHeaderCell>Registration</TableHeaderCell>
                  <TableHeaderCell>Fleet #</TableHeaderCell>
                  <TableHeaderCell>Make/Model</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                </tr>
              </TableHead>
              <tbody>
                {vehicles.map((v) => (
                  <TableRow key={v.id}>
                    <TableCell>
                      <Link href={`/admin/vehicles/${v.id}`} className="font-mono text-ink hover:underline">
                        {v.registrationNumber}
                      </Link>
                    </TableCell>
                    <TableCell className="text-ink-2">{v.fleetNumber ?? "—"}</TableCell>
                    <TableCell className="text-ink-2">{[v.make, v.model].filter(Boolean).join(" ") || "—"}</TableCell>
                    <TableCell><StatusBadge status={v.operationalStatus === "OPERATIONAL" ? "active" : "inactive"} label={humanizeStatus(v.operationalStatus)} /></TableCell>
                  </TableRow>
                ))}
                {vehicles.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-[13px] text-ink-3">
                      No vehicles found
                    </td>
                  </tr>
                )}
              </tbody>
            </Table>
          )}

          {totalPages > 1 && (
            <div className="mt-4 flex items-center justify-between text-[13px]">
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </Button>
              <span className="text-ink-3">
                Page {page} of {totalPages}
              </span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </Button>
            </div>
          )}
        </Card>
      </div>
    </main>
  );
}
