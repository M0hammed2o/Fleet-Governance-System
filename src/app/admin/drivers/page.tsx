"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, StatusBadge, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";
import type { StatusKey } from "@/components/ui";

interface DriverRow {
  id: string;
  name: string;
  employeeNumber: string | null;
  status: "ACTIVE" | "SUSPENDED" | "BLACKLISTED";
  licenceExpiry: string | null;
}

const STATUS_KEY: Record<DriverRow["status"], StatusKey> = {
  ACTIVE: "active",
  SUSPENDED: "inactive",
  BLACKLISTED: "critical",
};

export default function DriversPage() {
  const [drivers, setDrivers] = useState<DriverRow[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [employeeNumber, setEmployeeNumber] = useState("");
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = new URL("/api/drivers", window.location.origin);
      if (search) url.searchParams.set("search", search);
      url.searchParams.set("page", String(page));
      const res = await fetch(url.toString());
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load drivers");
      setDrivers(data.items);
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
      const res = await fetch("/api/drivers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, employeeNumber: employeeNumber || undefined }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create driver");
        return;
      }
      setName("");
      setEmployeeNumber("");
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
        <h1 className="text-[30px] font-semibold text-ink">Drivers</h1>

        <Card>
          <h2 className="mb-4 text-[15px] font-semibold text-ink">Add a driver</h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Full name"
              required
            />
            <Input
              value={employeeNumber}
              onChange={(e) => setEmployeeNumber(e.target.value)}
              placeholder="Employee number (optional)"
            />
            <Button type="submit" disabled={creating} loading={creating} loadingText="Adding…">
              Add driver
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
            placeholder="Search by name, employee number, or licence number…"
          />

          {loading && <p className="text-[13px] text-ink-3">Loading…</p>}
          {!loading && (
            <Table minWidth={480}>
              <TableHead>
                <tr>
                  <TableHeaderCell>Name</TableHeaderCell>
                  <TableHeaderCell>Employee #</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Licence expiry</TableHeaderCell>
                </tr>
              </TableHead>
              <tbody>
                {drivers.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell>
                      <Link href={`/admin/drivers/${d.id}`} className="font-medium text-ink hover:underline">
                        {d.name}
                      </Link>
                    </TableCell>
                    <TableCell className="text-ink-2">{d.employeeNumber ?? "—"}</TableCell>
                    <TableCell><StatusBadge status={STATUS_KEY[d.status]} label={humanizeStatus(d.status)} /></TableCell>
                    <TableCell className="text-ink-2">{d.licenceExpiry ? new Date(d.licenceExpiry).toLocaleDateString() : "—"}</TableCell>
                  </TableRow>
                ))}
                {drivers.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-4 text-center text-[13px] text-ink-3">
                      No drivers found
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
