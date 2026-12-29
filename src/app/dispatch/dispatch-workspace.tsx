"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, Select, StatusBadge, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";

interface MovementRow {
  id: string;
  referenceCode: string;
  movementType: string;
  status: string;
  destination: string | null;
  expectedReturnAt: string | null;
  overdue: boolean;
  overdueByMinutes: number | null;
  vehicle: { registrationNumber: string };
  driver: { name: string };
}

interface Option {
  id: string;
  label: string;
}

/**
 * The dispatcher's own home, deliberately outside /admin/* — dispatch is day-to-day operations,
 * not tenant administration, and the persona audit (docs/pilot/PERSONA_COVERAGE_AUDIT.md D1-D3)
 * found the dispatcher had no entry route that was not an admin URL. /admin/movements now
 * redirects here, so there is one page and one API behind it, not a second copy.
 *
 * OVERDUE is not a ninth movement status. It is a derived view over IN_PROGRESS — past the
 * tenant's late-return grace period (lib/movements/overdue.ts) — computed server-side and
 * returned as a flag on every row, so the badge shows in every filter, not only this one.
 */
const STATUS_FILTERS = [
  "ALL",
  "OVERDUE",
  "DRAFT",
  "SUBMITTED",
  "APPROVED",
  "REJECTED",
  "CANCELLED",
  "EXPIRED",
  "IN_PROGRESS",
  "COMPLETED",
];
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

function formatOverdue(minutes: number | null) {
  if (minutes === null) return "";
  if (minutes < 60) return `${minutes} min late`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours} h late` : `${hours} h ${rest} min late`;
}

export function DispatchWorkspace() {
  const router = useRouter();
  const searchParams = useSearchParams();
  // The filter lives in the URL, like the driver detail tabs do, so the dashboard's
  // "Overdue vehicles" and "Approvals waiting" cards can link straight to the view they
  // name, and a dispatcher can keep that link.
  const requestedFilter = searchParams.get("filter");
  const statusFilter = STATUS_FILTERS.includes(requestedFilter ?? "") ? requestedFilter! : "ALL";
  const setStatusFilter = useCallback(
    (next: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (next === "ALL") params.delete("filter");
      else params.set("filter", next);
      const query = params.toString();
      router.replace(query ? `?${query}` : "/dispatch", { scroll: false });
    },
    [router, searchParams],
  );

  const [movements, setMovements] = useState<MovementRow[]>([]);
  const [total, setTotal] = useState(0);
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
    approvedCargoSummary: "",
    sealOrContainerReference: "",
    expectedDepartureAt: "",
    expectedReturnAt: "",
  });
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const url = new URL("/api/movements", window.location.origin);
      if (statusFilter === "OVERDUE") url.searchParams.set("overdue", "true");
      else if (statusFilter !== "ALL") url.searchParams.set("status", statusFilter);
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
          approvedCargoSummary: form.approvedCargoSummary || undefined,
          sealOrContainerReference: form.sealOrContainerReference || undefined,
          // datetime-local is the dispatcher's local time; send an absolute instant.
          expectedDepartureAt: form.expectedDepartureAt ? new Date(form.expectedDepartureAt).toISOString() : undefined,
          expectedReturnAt: form.expectedReturnAt ? new Date(form.expectedReturnAt).toISOString() : undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to create movement");
        return;
      }
      setForm((f) => ({ ...f, destination: "", deliveryOrCollectionReference: "", senderName: "", recipientName: "", approvedCargoSummary: "", sealOrContainerReference: "", expectedDepartureAt: "", expectedReturnAt: "" }));
      await load();
    } finally {
      setCreating(false);
    }
  }

  const overdueCount = movements.filter((m) => m.overdue).length;

  return (
    <main className="min-h-screen bg-canvas p-8">
      <div className="mx-auto max-w-3xl space-y-6">
        <div>
          <h1 className="text-[30px] font-semibold text-ink">Dispatch</h1>
          <p className="mt-1 text-[13px] text-ink-3">Movement authorisations, and which vehicles are late back.</p>
        </div>

        {overdueCount > 0 && statusFilter !== "OVERDUE" && (
          <div className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md">
            <p className="text-[13px] font-semibold text-crit-dark">
              {overdueCount} {overdueCount === 1 ? "vehicle is" : "vehicles are"} past the expected return time on this page.
            </p>
            <Button variant="link" size="sm" onClick={() => setStatusFilter("OVERDUE")}>
              Show overdue only
            </Button>
          </div>
        )}

        <Card>
          <h2 className="mb-4 text-[15px] font-semibold text-ink">New movement request</h2>
          <form onSubmit={handleCreate} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Select aria-label="Site" value={form.siteId} onChange={(e) => setForm((f) => ({ ...f, siteId: e.target.value }))}>
              {sites.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </Select>
            <Select aria-label="Trip type" value={form.movementType} onChange={(e) => setForm((f) => ({ ...f, movementType: e.target.value }))}>
              {MOVEMENT_TYPES.map((t) => (
                <option key={t} value={t}>{humanizeStatus(t)}</option>
              ))}
            </Select>
            <Select aria-label="Vehicle" value={form.vehicleId} onChange={(e) => setForm((f) => ({ ...f, vehicleId: e.target.value }))}>
              {vehicles.map((v) => (
                <option key={v.id} value={v.id}>{v.label}</option>
              ))}
            </Select>
            <Select aria-label="Driver" value={form.driverId} onChange={(e) => setForm((f) => ({ ...f, driverId: e.target.value }))}>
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
            <Input
              aria-label="Approved cargo"
              value={form.approvedCargoSummary}
              onChange={(e) => setForm((f) => ({ ...f, approvedCargoSummary: e.target.value }))}
              placeholder="Approved cargo (e.g. 18 pallets, packaged foods)"
            />
            <Input
              aria-label="Seal or container reference"
              value={form.sealOrContainerReference}
              onChange={(e) => setForm((f) => ({ ...f, sealOrContainerReference: e.target.value }))}
              placeholder="Seal / container reference"
              mono
            />
            <label className="flex flex-col text-[11.5px] font-semibold text-ink-2">Planned departure
              <Input type="datetime-local" aria-label="Planned departure" value={form.expectedDepartureAt} onChange={(e) => setForm((f) => ({ ...f, expectedDepartureAt: e.target.value }))} />
            </label>
            <label className="flex flex-col text-[11.5px] font-semibold text-ink-2">Expected return
              <Input type="datetime-local" aria-label="Expected return" value={form.expectedReturnAt} onChange={(e) => setForm((f) => ({ ...f, expectedReturnAt: e.target.value }))} />
            </label>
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
            <Select aria-label="Filter by status" className="w-auto" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              {STATUS_FILTERS.map((s) => (
                <option key={s} value={s}>{s === "OVERDUE" ? "Overdue (late back)" : humanizeStatus(s)}</option>
              ))}
            </Select>
            <span className="text-[13px] text-ink-3">{total} total</span>
          </div>

          {statusFilter === "OVERDUE" && (
            <p className="mb-3 text-[11.5px] text-ink-3">
              In progress and past the expected return time, allowing this company&apos;s late-return grace period.
              Overdue is worked out from the movement&apos;s own times — it is not a status anyone sets.
            </p>
          )}

          {loading && <p className="text-[13px] text-ink-3">Loading…</p>}
          {!loading && (
            <Table minWidth={560}>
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
                    <TableCell className="text-ink-2">
                      {m.overdue ? (
                        <span className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status="critical" label="Overdue" />
                          <span className="text-[11.5px] text-crit-dark">{formatOverdue(m.overdueByMinutes)}</span>
                        </span>
                      ) : (
                        humanizeStatus(m.status)
                      )}
                    </TableCell>
                  </TableRow>
                ))}
                {movements.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-4 text-center text-[13px] text-ink-3">
                      {statusFilter === "OVERDUE" ? "Nothing is overdue." : "No movements found"}
                    </td>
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
