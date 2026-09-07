"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, Select, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";

interface MovementRow {
  id: string;
  referenceCode: string;
  movementType: string;
  status: string;
  destination: string | null;
  vehicle: { registrationNumber: string };
  driver: { name: string };
}

interface Option {
  id: string;
  label: string;
}

const STATUS_FILTERS = ["ALL", "DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "CANCELLED", "EXPIRED", "IN_PROGRESS", "COMPLETED"];
const MOVEMENT_TYPES = [
  "ENTRY",
  "EXIT",
  "DELIVERY",
  "COLLECTION",
  "RETURN",
  "SITE_TRANSFER",
  "MAINTENANCE",
  "OTHER",
  "SALES_VISIT",
  "SERVICE",
  "AUTHORISED_PRIVATE_USE",
];

export default function MovementsPage() {
  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [total, setTotal] = useState(0);
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [sites, setSites] = useState<Option[]>([]);
  const [vehicles, setVehicles] = useState<Option[]>([]);
  const [drivers, setDrivers] = useState<Option[]>([]);
  const [form, setForm] = useState({
    siteId: "",
    vehicleId: "",
    driverId: "",
    movementType: "DELIVERY",
    destination: "",
    deliveryOrCollectionReference: "",
    senderName: "",
    recipientName: "",
  });
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = new URL("/api/movements", window.location.origin);
      if (statusFilter !== "ALL") url.searchParams.set("status", statusFilter);
      const [movementsRes, sitesRes, vehiclesRes, driversRes] = await Promise.all([
        fetch(url.toString()),
        fetch("/api/admin/sites"),
        fetch("/api/vehicles?pageSize=100"),
        fetch("/api/drivers?pageSize=100"),
      ]);
      const movementsData = await movementsRes.json();
      const sitesData = await sitesRes.json();
      const vehiclesData = await vehiclesRes.json();
      const driversData = await driversRes.json();
      if (!movementsRes.ok) throw new Error(movementsData.error ?? "Failed to load movements");

      setMovements(movementsData.items);
      setTotal(movementsData.total);
      if (sitesRes.ok) {
        const opts = sitesData.sites.map((s: { id: string; name: string }) => ({ id: s.id, label: s.name }));
        setSites(opts);
        setForm((f) => ({ ...f, siteId: f.siteId || opts[0]?.id || "" }));
      }
      if (vehiclesRes.ok) {
        const opts = vehiclesData.items.map((v: { id: string; registrationNumber: string }) => ({ id: v.id, label: v.registrationNumber }));
        setVehicles(opts);
        setForm((f) => ({ ...f, vehicleId: f.vehicleId || opts[0]?.id || "" }));
      }
      if (driversRes.ok) {
        const opts = driversData.items.map((d: { id: string; name: string }) => ({ id: d.id, label: d.name }));
        setDrivers(opts);
        setForm((f) => ({ ...f, driverId: f.driverId || opts[0]?.id || "" }));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [statusFilter]);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setCreating(true);
    try {
      const res = await fetch("/api/movements", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          destination: form.destination || undefined,
          deliveryOrCollectionReference: form.deliveryOrCollectionReference || undefined,
          senderName: form.senderName || undefined,
          recipientName: form.recipientName || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create movement");
        return;
      }
      setForm((f) => ({ ...f, destination: "", deliveryOrCollectionReference: "", senderName: "", recipientName: "" }));
      await load();
    } finally {
      setCreating(false);
    }
  }

  return (
    <main className="min-h-screen bg-canvas p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <h1 className="text-[30px] font-semibold text-ink">Movement authorisations</h1>

        <Card>
          <h2 className="mb-4 text-[15px] font-semibold text-ink">New movement request</h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select value={form.siteId} onChange={(e) => setForm((f) => ({ ...f, siteId: e.target.value }))}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </Select>
            <Select value={form.movementType} onChange={(e) => setForm((f) => ({ ...f, movementType: e.target.value }))}>
              {MOVEMENT_TYPES.map((t) => (
                <option key={t} value={t}>{humanizeStatus(t)}</option>
              ))}
            </Select>
            <Select value={form.vehicleId} onChange={(e) => setForm((f) => ({ ...f, vehicleId: e.target.value }))}>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </Select>
            <Select value={form.driverId} onChange={(e) => setForm((f) => ({ ...f, driverId: e.target.value }))}>
              {drivers.map((d) => (
                <option key={d.id} value={d.id}>{d.label}</option>
              ))}
            </Select>
            <Input
              value={form.destination}
              onChange={(e) => setForm((f) => ({ ...f, destination: e.target.value }))}
              placeholder="Destination"
            />
            <Input
              value={form.deliveryOrCollectionReference}
              onChange={(e) => setForm((f) => ({ ...f, deliveryOrCollectionReference: e.target.value }))}
              placeholder="Delivery/collection note #"
            />
            <Input
              value={form.senderName}
              onChange={(e) => setForm((f) => ({ ...f, senderName: e.target.value }))}
              placeholder="Sender name"
            />
            <Input
              value={form.recipientName}
              onChange={(e) => setForm((f) => ({ ...f, recipientName: e.target.value }))}
              placeholder="Recipient name"
            />
            <Button
              type="submit"
              disabled={creating || !form.siteId || !form.vehicleId || !form.driverId}
              loading={creating}
              loadingText="Creating…"
              className="sm:col-span-2"
            >
              Create draft
            </Button>
          </form>
          {error && <div role="alert" className="mt-3 rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        </Card>

        <Card>
          <div className="mb-4 flex items-center justify-between">
            <Select className="w-auto" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            </Select>
            <span className="text-[13px] text-ink-3">{total} total</span>
          </div>

          {loading && <p className="text-[13px] text-ink-3">Loading…</p>}
          {!loading && (
            <Table minWidth={480}>
              <TableHead>
                <tr>
                  <TableHeaderCell>Reference</TableHeaderCell>
                  <TableHeaderCell>Type</TableHeaderCell>
                  <TableHeaderCell>Vehicle</TableHeaderCell>
                  <TableHeaderCell>Driver</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                </tr>
              </TableHead>
              <tbody>
                {movements.map((m) => (
                  <TableRow key={m.id}>
                    <TableCell>
                      <Link href={`/admin/movements/${m.id}`} className="font-mono text-[11.5px] text-ink hover:underline">
                        {m.referenceCode}
                      </Link>
                    </TableCell>
                    <TableCell className="text-ink-2">{humanizeStatus(m.movementType)}</TableCell>
                    <TableCell className="font-mono text-ink-2">{m.vehicle.registrationNumber}</TableCell>
                    <TableCell className="text-ink-2">{m.driver.name}</TableCell>
                    <TableCell className="text-ink-2">{humanizeStatus(m.status)}</TableCell>
                  </TableRow>
                ))}
                {movements.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-[13px] text-ink-3">No movements found</td>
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
