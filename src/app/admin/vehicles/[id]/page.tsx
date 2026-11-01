"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, use, useCallback, useEffect, useMemo, useState } from "react";
import { ComplianceDocumentsPanel, type ComplianceDocument } from "@/components/compliance-documents-panel";
import { PrivateProfileUpload } from "@/components/private-profile-upload";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, Select, StatusBadge, Tabs, TabPanel } from "@/components/ui";

interface Vehicle {
  id: string; registrationNumber: string; fleetNumber: string | null; vin: string | null; engineNumber: string | null;
  make: string | null; model: string | null; year: number | null; colour: string | null; category: string; bodyType: string | null; ownership: string;
  fuelType: string | null; tankCapacityLitres: number | null; fuelConsumptionLper100km: number | null; carryingCapacityTonnes: number | null; department: string | null;
  odometerReading: number | null; fuelLevelPercent: number | null; serviceIntervalKm: number | null; nextServiceOdometer: number | null;
  nextServiceDate: string | null; imageMediaAssetId: string | null; gpsStatus: string; licenceDiscExpiry: string | null;
  roadworthyExpiry: string | null; insuranceExpiry: string | null; baselineConditionNotes: string | null;
  operationalStatus: "OPERATIONAL" | "WORKSHOP_LOCKOUT" | "SECURITY_LOCKOUT" | "DECOMMISSIONED";
  assignedDriver: { id: string; name: string } | null;
  tyrePositionConfig: { name: string; positions: { id: string; code: string; label: string }[] } | null;
  tyres: { positionDefinitionId: string; brand: string | null; size: string | null }[];
}
interface Assignment { id: string; status: string; effectiveFrom: string; effectiveTo: string | null; reason: string; endReason: string | null; driver: { id: string; name: string; employeeNumber: string | null }; assignedBy: { name: string } }
interface GateActivity { id: string; status: string; direction: string; decision: string | null; createdAt: string; driver: { id: string; name: string } | null; gate: { name: string }; exceptions: Array<{ id: string; severity: string; description: string; resolvedAt: string | null }> }
interface TelematicsEvent { id: string; source: string; recordedAt: string; freshness: string; isSynthetic: boolean; speedKmh: number | null; odometerKm: number | null; confidenceLimitations: string | null }
interface TrackerDataSummary { kind: string; label: string; warning: string }
const STATUS_OPTIONS = ["OPERATIONAL", "WORKSHOP_LOCKOUT", "SECURITY_LOCKOUT", "DECOMMISSIONED"] as const;
const VEHICLE_CATEGORIES = ["TRUCK", "TRUCK_DUAL_REAR_WHEEL", "BAKKIE_PICKUP", "VAN", "PASSENGER", "SALES_REPRESENTATIVE", "TRAILER", "PLANT_EQUIPMENT", "LIGHT_COMMERCIAL", "OTHER", "CUSTOM"];
const BODY_TYPES: Array<[string, string]> = [["", "Derive from category"], ["ARTICULATED_TRUCK", "Articulated truck"], ["BOX_TRUCK", "Box truck"], ["TANKER", "Tanker"], ["SINGLE_CAB_BAKKIE", "Single-cab bakkie"], ["DOUBLE_CAB_BAKKIE", "Double-cab bakkie"], ["PANEL_VAN", "Panel van"], ["MINIBUS", "Minibus"], ["SEDAN", "Sedan"], ["SUV", "SUV"]];
const TAB_KEYS = ["overview", "assignment", "documents", "movements", "tracker", "tyres", "history"] as const;
type TabKey = (typeof TAB_KEYS)[number];

function dateValue(value: string | null) { return value?.slice(0, 10) ?? ""; }

function FormField({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-[11.5px] font-semibold text-ink-2">{label}<div className="mt-1">{children}</div></label>;
}

export default function VehicleDetailPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<main className="p-8 text-[13px] text-ink-3">Loading…</main>}>
      <VehicleDetailContent params={params} />
    </Suspense>
  );
}

function VehicleDetailContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const router = useRouter();
  const searchParams = useSearchParams();
  const [vehicle, setVehicle] = useState<Vehicle | null>(null);
  const [documents, setDocuments] = useState<ComplianceDocument[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [gateActivity, setGateActivity] = useState<GateActivity[]>([]);
  const [auditHistory, setAuditHistory] = useState<Array<{ id: string; timestamp: string; action: string; reason: string | null; user: { name: string } | null }>>([]);
  const [telematics, setTelematics] = useState<TelematicsEvent[]>([]);
  const [trackerDataSummary, setTrackerDataSummary] = useState<TrackerDataSummary>({ kind: "UNAVAILABLE", label: "Tracker data unavailable", warning: "Missing tracker data is not proof of misconduct." });
  const [trackerMappingStatus, setTrackerMappingStatus] = useState("UNMAPPED");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const response = await fetch(`/api/vehicles/${id}`); const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? "Failed to load vehicle");
      setVehicle(data.vehicle); setDocuments(data.documents); setAssignments(data.assignments ?? []); setGateActivity(data.gateActivity ?? []);
      setAuditHistory(data.auditHistory ?? []); setTelematics(data.recentTelematicsEvents ?? []);
      setTrackerDataSummary(data.trackerDataSummary); setTrackerMappingStatus(data.trackerMappingStatus);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "Failed to load"); } finally { setLoading(false); }
  }, [id]);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function setStatus(operationalStatus: (typeof STATUS_OPTIONS)[number]) {
    if (operationalStatus === "DECOMMISSIONED" && !window.confirm("Decommission this vehicle? It will no longer be usable for dispatch or gate activity.")) return;
    const response = await fetch(`/api/vehicles/${id}/status`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ operationalStatus }) });
    const data = await response.json(); if (!response.ok) setError(data.error ?? "Failed to update status"); else await load();
  }
  async function updateVehicle(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const optional = (name: string) => form.get(name) || undefined;
    const response = await fetch(`/api/vehicles/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      registrationNumber: form.get("registrationNumber"), fleetNumber: optional("fleetNumber"), vin: form.get("vin") || "", engineNumber: optional("engineNumber"), make: optional("make"), model: optional("model"), year: optional("year"), colour: optional("colour"),
      category: form.get("category"), bodyType: form.get("bodyType") ?? undefined, ownership: form.get("ownership"), department: optional("department"), carryingCapacityTonnes: optional("carryingCapacityTonnes"), fuelType: optional("fuelType"), tankCapacityLitres: optional("tankCapacityLitres"), fuelConsumptionLper100km: optional("fuelConsumptionLper100km"), odometerReading: optional("odometerReading"),
      serviceIntervalKm: optional("serviceIntervalKm"), nextServiceOdometer: optional("nextServiceOdometer"), nextServiceDate: optional("nextServiceDate"), licenceDiscExpiry: optional("licenceDiscExpiry"), roadworthyExpiry: optional("roadworthyExpiry"), insuranceExpiry: optional("insuranceExpiry"),
    }) });
    const data = await response.json(); if (!response.ok) setError(data.error ?? "Vehicle details could not be saved"); else await load();
  }

  const hasTyres = Boolean(vehicle?.tyrePositionConfig);
  const tabItems = useMemo(() => [
    { key: "overview" as const, label: "Overview" },
    { key: "assignment" as const, label: "Assignment" },
    { key: "documents" as const, label: "Documents" },
    { key: "movements" as const, label: "Movements" },
    { key: "tracker" as const, label: "Tracker" },
    ...(hasTyres ? [{ key: "tyres" as const, label: "Tyres" }] : []),
    { key: "history" as const, label: "History" },
  ], [hasTyres]);

  const requestedTab = searchParams.get("tab");
  const activeTab: TabKey = (TAB_KEYS as readonly string[]).includes(requestedTab ?? "") && tabItems.some((t) => t.key === requestedTab)
    ? (requestedTab as TabKey)
    : "overview";

  function selectTab(key: string) {
    const next = new URLSearchParams(searchParams.toString());
    next.set("tab", key);
    router.replace(`?${next.toString()}`, { scroll: false });
  }

  if (loading) return <main className="p-8 text-[13px] text-ink-3">Loading…</main>;
  if (!vehicle) return <main className="p-8 text-[13px] text-crit-dark">{error ?? "Vehicle not found"}</main>;

  return (
    <main className="min-h-screen bg-canvas p-4 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <Card className="p-lg sm:p-xl">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="font-mono text-[24px] font-bold text-ink">{vehicle.registrationNumber}</h1>
              <p className="text-[13px] text-ink-3">{vehicle.fleetNumber ?? "No fleet number"} · {[vehicle.make, vehicle.model].filter(Boolean).join(" ") || "Unknown make/model"}</p>
            </div>
            <StatusBadge status={vehicle.operationalStatus === "OPERATIONAL" ? "active" : "inactive"} label={vehicle.operationalStatus.replaceAll("_", " ")} />
          </div>
          {error && <div role="alert" className="mt-3 rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        </Card>

        <Tabs items={tabItems} value={activeTab} onChange={selectTab} />

        <TabPanel active={activeTab === "overview"}>
          <div className="space-y-6">
            <Card>
              <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2 lg:grid-cols-4">
                <dt className="text-ink-3">VIN/chassis</dt><dd className="font-mono text-ink">{vehicle.vin ?? "—"}</dd>
                <dt className="text-ink-3">Category</dt><dd className="text-ink">{vehicle.category.replaceAll("_", " ")}</dd>
                <dt className="text-ink-3">Current driver</dt><dd className="text-ink">{vehicle.assignedDriver ? <Link className="inline-flex min-h-6 items-center font-medium hover:underline" href={`/admin/drivers/${vehicle.assignedDriver.id}`}>{vehicle.assignedDriver.name}</Link> : "Unassigned"}</dd>
                <dt className="text-ink-3">Department</dt><dd className="text-ink">{vehicle.department ?? "—"}</dd>
                <dt className="text-ink-3">Capacity</dt><dd className="text-ink">{vehicle.carryingCapacityTonnes ? `${vehicle.carryingCapacityTonnes} tonnes` : "Not applicable"}</dd>
                <dt className="text-ink-3">Odometer</dt><dd className="font-mono text-ink">{vehicle.odometerReading?.toLocaleString() ?? "—"} km</dd>
                <dt className="text-ink-3">Next service</dt><dd className="font-mono text-ink">{vehicle.nextServiceOdometer?.toLocaleString() ?? "—"} km</dd>
                <dt className="text-ink-3">Ownership</dt><dd className="text-ink">{vehicle.ownership}</dd>
              </dl>

              <div className="mt-4 grid gap-2 rounded-control bg-sunken p-md text-[13px] sm:grid-cols-2">
                <div><dt className="text-[11px] text-ink-3">Tracker source</dt><dd className="font-semibold text-warn-dark">{trackerDataSummary.label}</dd></div>
                <div><dt className="text-[11px] text-ink-3">Mapping status</dt><dd className="font-medium text-ink">{trackerMappingStatus}</dd></div>
              </div>
              <p role="status" className="mt-3 rounded-control border border-warn-line bg-warn-tint p-md text-[13px] text-warn-dark">{trackerDataSummary.warning}</p>

              <div className="mt-4 flex flex-wrap gap-2">
                {STATUS_OPTIONS.filter((status) => status !== vehicle.operationalStatus).map((status) => (
                  <Button key={status} variant="secondary" onClick={() => setStatus(status)}>Set {status.replaceAll("_", " ").toLowerCase()}</Button>
                ))}
              </div>

              <details className="mt-5 rounded-panel bg-sunken p-lg">
                <summary className="cursor-pointer text-[13px] font-semibold text-ink">Edit vehicle master data</summary>
                <form onSubmit={updateVehicle} className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  <FormField label="Registration"><Input required name="registrationNumber" defaultValue={vehicle.registrationNumber} mono /></FormField>
                  <FormField label="Fleet/asset number"><Input name="fleetNumber" defaultValue={vehicle.fleetNumber ?? ""} /></FormField>
                  <FormField label="VIN/chassis"><Input name="vin" defaultValue={vehicle.vin ?? ""} mono /></FormField>
                  <FormField label="Engine number"><Input name="engineNumber" defaultValue={vehicle.engineNumber ?? ""} mono /></FormField>
                  <FormField label="Make"><Input name="make" defaultValue={vehicle.make ?? ""} /></FormField>
                  <FormField label="Model"><Input name="model" defaultValue={vehicle.model ?? ""} /></FormField>
                  <FormField label="Year"><Input name="year" type="number" defaultValue={vehicle.year ?? ""} /></FormField>
                  <FormField label="Colour"><Input name="colour" defaultValue={vehicle.colour ?? ""} /></FormField>
                  <FormField label="Category"><Select name="category" defaultValue={vehicle.category}>{VEHICLE_CATEGORIES.map((item) => <option key={item}>{item}</option>)}</Select></FormField>
                  <FormField label="Body type (fleet visual)"><Select name="bodyType" defaultValue={vehicle.bodyType ?? ""}>{BODY_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></FormField>
                  <FormField label="Truck capacity (tonnes)"><Input name="carryingCapacityTonnes" type="number" step="0.1" defaultValue={vehicle.carryingCapacityTonnes ?? ""} /></FormField>
                  <FormField label="Department"><Input name="department" defaultValue={vehicle.department ?? ""} /></FormField>
                  <FormField label="Ownership"><Select name="ownership" defaultValue={vehicle.ownership}><option>OWNED</option><option>LEASED</option><option>CONTRACTOR</option><option>THIRD_PARTY</option></Select></FormField>
                  <FormField label="Fuel type"><Select name="fuelType" defaultValue={vehicle.fuelType ?? ""}><option value="">Not applicable</option><option>PETROL</option><option>DIESEL</option><option>ELECTRIC</option><option>HYBRID</option><option>OTHER</option></Select></FormField>
                  <FormField label="Tank capacity (L)"><Input name="tankCapacityLitres" type="number" step="0.1" defaultValue={vehicle.tankCapacityLitres ?? ""} /></FormField>
                  <FormField label="Fuel consumption (L/100km)"><Input name="fuelConsumptionLper100km" type="number" step="0.1" defaultValue={vehicle.fuelConsumptionLper100km ?? ""} /></FormField>
                  <FormField label="Current odometer"><Input name="odometerReading" type="number" defaultValue={vehicle.odometerReading ?? ""} /></FormField>
                  <FormField label="Service interval (km)"><Input name="serviceIntervalKm" type="number" defaultValue={vehicle.serviceIntervalKm ?? ""} /></FormField>
                  <FormField label="Next service odometer"><Input name="nextServiceOdometer" type="number" defaultValue={vehicle.nextServiceOdometer ?? ""} /></FormField>
                  <FormField label="Next service date"><Input name="nextServiceDate" type="date" defaultValue={dateValue(vehicle.nextServiceDate)} /></FormField>
                  <FormField label="Licence expiry"><Input name="licenceDiscExpiry" type="date" defaultValue={dateValue(vehicle.licenceDiscExpiry)} /></FormField>
                  <FormField label="Roadworthy expiry"><Input name="roadworthyExpiry" type="date" defaultValue={dateValue(vehicle.roadworthyExpiry)} /></FormField>
                  <FormField label="Insurance expiry"><Input name="insuranceExpiry" type="date" defaultValue={dateValue(vehicle.insuranceExpiry)} /></FormField>
                  <Button type="submit" className="sm:col-span-2 lg:col-span-3">Save vehicle details</Button>
                </form>
              </details>
            </Card>

            <PrivateProfileUpload ownerType="VEHICLE_IMAGE" ownerId={vehicle.id} currentMediaAssetId={vehicle.imageMediaAssetId} linkEndpoint={`/api/vehicles/${vehicle.id}`} linkField="imageMediaAssetId" label={`Vehicle image for ${vehicle.registrationNumber}`} onChanged={load} />
          </div>
        </TabPanel>

        <TabPanel active={activeTab === "assignment"}>
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="text-[21px] font-semibold text-ink">Assignment history</h2>
              <Link href="/admin/assignments" className="inline-flex min-h-6 items-center text-[13px] font-semibold text-accent hover:underline">Manage</Link>
            </div>
            <ul className="mt-3 space-y-2 text-[13px]">
              {assignments.map((assignment) => (
                <li key={assignment.id} className="rounded-control bg-sunken p-md">
                  <Link href={`/admin/drivers/${assignment.driver.id}`} className="inline-flex min-h-6 items-center font-medium text-ink hover:underline">{assignment.driver.name}</Link> · <strong className="text-ink">{humanizeStatus(assignment.status)}</strong>
                  <span className="block text-[11.5px] text-ink-3">{new Date(assignment.effectiveFrom).toLocaleString()} – {assignment.effectiveTo ? new Date(assignment.effectiveTo).toLocaleString() : "current"} · {assignment.assignedBy.name}</span>
                  <span className="block text-[12px] text-ink-2">{assignment.endReason ?? assignment.reason}</span>
                </li>
              ))}
              {assignments.length === 0 && <li className="text-ink-3">No assignment history.</li>}
            </ul>
          </Card>
        </TabPanel>

        <TabPanel active={activeTab === "documents"}>
          <ComplianceDocumentsPanel ownerType="VEHICLE" ownerId={vehicle.id} documents={documents} onChanged={load} />
        </TabPanel>

        <TabPanel active={activeTab === "movements"}>
          <Card>
            <h2 className="text-[21px] font-semibold text-ink">Gate movements, inspections and exceptions</h2>
            <ul className="mt-3 space-y-2 text-[13px]">
              {gateActivity.map((event) => (
                <li key={event.id} className="border-b border-line-soft pb-2">
                  <Link href={`/gate/events/${event.id}`} className="inline-flex min-h-6 items-center font-medium text-ink hover:underline">{event.direction} · {event.gate.name}</Link>
                  <span className="block text-[11.5px] text-ink-3">{humanizeStatus(event.decision ?? event.status)} · {new Date(event.createdAt).toLocaleString()} · {event.driver?.name ?? "No driver"}</span>
                  {event.exceptions.map((item) => <span key={item.id} className="block text-[11.5px] text-crit-dark">{humanizeStatus(item.severity)}: {item.description} · {item.resolvedAt ? "resolved" : "open"}</span>)}
                </li>
              ))}
              {gateActivity.length === 0 && <li className="text-ink-3">No recorded gate movements.</li>}
            </ul>
          </Card>
        </TabPanel>

        <TabPanel active={activeTab === "tracker"}>
          <Card>
            <h2 className="text-[21px] font-semibold text-ink">Tracker provenance</h2>
            <p className="mt-2 text-[11px] font-semibold text-warn-dark">DEMONSTRATION TRACKING — SYNTHETIC OR MANUALLY ENTERED; NOT A LIVE PROVIDER FEED</p>
            <ul className="mt-3 space-y-2 text-[13px]">
              {telematics.map((event) => (
                <li key={event.id} className="border-b border-line-soft pb-2">
                  <strong className="text-ink">{event.isSynthetic ? "Synthetic" : event.source}</strong> · {event.freshness}
                  <span className="block text-[11.5px] text-ink-3">{new Date(event.recordedAt).toLocaleString()} · {event.speedKmh ?? "—"} km/h · {event.odometerKm ?? "—"} km</span>
                  {event.confidenceLimitations && <span className="block text-[11.5px] text-ink-2">{event.confidenceLimitations}</span>}
                </li>
              ))}
              {telematics.length === 0 && <li className="text-ink-3">No tracker records. This does not imply misconduct.</li>}
            </ul>
          </Card>
        </TabPanel>

        {hasTyres && (
          <TabPanel active={activeTab === "tyres"}>
            <Card>
              <h2 className="text-[21px] font-semibold text-ink">Tyres — {vehicle.tyrePositionConfig!.name}</h2>
              <ul className="mt-3 grid grid-cols-2 gap-2 text-[13px] sm:grid-cols-4">
                {vehicle.tyrePositionConfig!.positions.map((position) => {
                  const tyre = vehicle.tyres.find((item) => item.positionDefinitionId === position.id);
                  return (
                    <li key={position.id} className="rounded-control border border-line p-sm">
                      <strong className="text-ink">{position.label}</strong>
                      <span className="block text-ink-3">{tyre ? `${tyre.brand ?? "—"} ${tyre.size ?? ""}` : "No data"}</span>
                    </li>
                  );
                })}
              </ul>
            </Card>
          </TabPanel>
        )}

        <TabPanel active={activeTab === "history"}>
          <Card>
            <h2 className="text-[21px] font-semibold text-ink">Audit chronology</h2>
            <ul className="mt-3 grid gap-2 text-[13px] sm:grid-cols-2">
              {auditHistory.map((entry) => (
                <li key={entry.id} className="rounded-control bg-sunken p-md">
                  <strong className="text-ink">{entry.action}</strong>
                  <span className="block text-[11.5px] text-ink-3">{new Date(entry.timestamp).toLocaleString()} · {entry.user?.name ?? "System"}{entry.reason ? ` · ${entry.reason}` : ""}</span>
                </li>
              ))}
              {auditHistory.length === 0 && <li className="text-ink-3">No matching audit events.</li>}
            </ul>
          </Card>
        </TabPanel>
      </div>
    </main>
  );
}
