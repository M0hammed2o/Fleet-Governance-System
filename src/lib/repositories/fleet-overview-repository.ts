import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import type { GateEventStatus, MovementStatus } from "@/generated/prisma/client";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";
import { overdueCutoff, isMovementOverdue } from "@/lib/movements/overdue";
import { FLEET_TYPES, pickRenderColour, resolveFleetType, type FleetTypeKey } from "@/lib/fleet-ui/vehicle-types";

/**
 * Maps the tenant's real records into the data contract the approved v0.3
 * fleet UI renders (handover §3), so the UI components stay as designed and
 * this is the only translation layer. Every query is tenant-scoped.
 *
 * Honesty rules baked in here, not left to the UI:
 * - no telemetry is invented: speed only comes from a fresh, non-synthetic
 *   tracker event; fuel only from a recorded value; otherwise null.
 * - trip "progress" is the share of the *planned* window elapsed (labelled as
 *   schedule-based), never a GPS position.
 * - unknown data is reported as "Not recorded", never a plausible default.
 */

export type FleetStatus = "on_route" | "loading" | "at_gate" | "delayed" | "issue" | "idle";
export type CheckState = "ok" | "warn" | "fail";

export interface FleetCheck {
  key: string;
  anchor: string | null;
  name: string;
  icon: string;
  state: CheckState;
  value: string;
  note: string;
  module: string;
  href: string | null;
}

export interface FleetCheckpoint {
  name: string;
  state: "passed" | "current" | "";
  time: string;
}

export interface FleetVehicleView {
  id: string;
  code: string;
  model: string;
  reg: string;
  type: FleetTypeKey | null;
  typeSource: "set" | "derived" | "unknown";
  color: string | null;
  imageMediaId: string | null;
  status: FleetStatus;
  statusDetail: string;
  driver: string | null;
  movement: { id: string; ref: string; status: string; href: string } | null;
  cargo: string;
  seal: string;
  from: string;
  to: string;
  depart: string;
  eta: string;
  progress: number;
  hasTrip: boolean;
  km: number | null;
  cap: number | null;
  compliance: number;
  checks: FleetCheck[];
  checkpoints: FleetCheckpoint[];
  lastInspection: string;
  nextService: string;
  fuel: number | null;
  speed: number | null;
  telemetry: string;
  href: string;
}

export interface FleetDriverView {
  id: string;
  name: string;
  initials: string;
  photoMediaId: string | null;
  employeeNo: string;
  phone: string | null;
  licence: string;
  licenceExpiry: string;
  licenceState: CheckState;
  prdp: string | null;
  prdpState: CheckState;
  status: string;
  tripsMonth: number;
  joined: string;
  depot: string;
  href: string;
}

export interface FleetAlertView {
  id: string;
  level: "critical" | "warning" | "info";
  vehicle: string | null;
  vehicleCode: string;
  title: string;
  detail: string;
  time: string;
  module: string;
  href: string;
}

export interface FleetGateEventView {
  id: string;
  time: string;
  vehicle: string;
  code: string;
  reg: string;
  gate: string;
  type: "in" | "out";
  result: string;
  href: string;
}

export interface FleetPerformanceView {
  labels: string[];
  onTime: Array<number | null>;
  trips: number[];
  measured: number;
}

const DAY = 86_400_000;
const ACTIVE_MOVEMENT_STATUSES = ["SUBMITTED", "APPROVED", "IN_PROGRESS"] as const;
const OPEN_GATE_STATUSES = ["EXPECTED", "INSPECTION_STARTED", "IDENTITY_PENDING", "IDENTITY_VERIFIED", "VEHICLE_CHECKS_IN_PROGRESS", "EXCEPTION_RAISED", "SUPERVISOR_REVIEW", "CLEARED"] as const;

function makeFormatters(timeZone: string) {
  const time = new Intl.DateTimeFormat("en-ZA", { timeZone, hour: "2-digit", minute: "2-digit", hour12: false });
  const date = new Intl.DateTimeFormat("en-ZA", { timeZone, day: "numeric", month: "short", year: "numeric" });
  const dayLabel = new Intl.DateTimeFormat("en-ZA", { timeZone, weekday: "short" });
  const dayMonth = new Intl.DateTimeFormat("en-ZA", { timeZone, day: "numeric", month: "short" });
  return {
    hhmm: (d: Date | null | undefined) => (d ? time.format(d) : "—"),
    date: (d: Date | null | undefined) => (d ? date.format(d) : "Not recorded"),
    weekday: (d: Date) => dayLabel.format(d),
    dayMonth: (d: Date) => dayMonth.format(d),
  };
}

function relativeDays(from: Date, now: Date): string {
  const days = Math.floor((now.getTime() - from.getTime()) / DAY);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  return `${days} days ago`;
}

function expiryState(expiry: Date | null, now: Date, warnDays: number): CheckState {
  if (!expiry) return "warn";
  if (expiry.getTime() < now.getTime()) return "fail";
  if (expiry.getTime() < now.getTime() + warnDays * DAY) return "warn";
  return "ok";
}

function initialsOf(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("") || "—";
}

function anchorsFor(type: FleetTypeKey | null) {
  const group = type ? FLEET_TYPES[type].group : null;
  return {
    disc: group && group !== "heavy" ? "windscreen" : null,
    seal: type === "articulated" ? "rear" : type === "box_truck" || type === "panel_van" ? "cargo" : type === "tanker" ? "valve" : group === "light" ? "bin" : null,
    service: type === "articulated" ? "driveWheel" : type === "box_truck" ? "tank" : null,
    tracker: group === "passenger" ? "side" : null,
  };
}

export async function getFleetOverview(tenantId: string, now = new Date()) {
  const [expiryWarningDays, lateReturnToleranceMinutes, tenant] = await Promise.all([
    getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.DOCUMENT_EXPIRY_WARNING_DAYS),
    getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.LATE_RETURN_TOLERANCE_MINUTES),
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true, timezone: true, demoWorkspace: true } }),
  ]);
  const fmt = makeFormatters(tenant.timezone || "Africa/Johannesburg");
  const cutoff = overdueCutoff(now, lateReturnToleranceMinutes);
  const monthStart = new Date(now.getTime() - 30 * DAY);

  const [vehicles, drivers, movements, openGateEvents, lastInspections, openExceptions, telemetry, recentGateEvents, monthlyTrips] = await Promise.all([
    prisma.vehicle.findMany({
      where: tenantWhere(tenantId, { archivedAt: null, operationalStatus: { not: "DECOMMISSIONED" as const } }),
      orderBy: [{ fleetNumber: "asc" }, { registrationNumber: "asc" }],
      take: 500,
    }),
    prisma.driver.findMany({ where: tenantWhere(tenantId, { archivedAt: null }), orderBy: { name: "asc" }, take: 1000 }),
    prisma.movementAuthorisation.findMany({
      where: tenantWhere(tenantId, { status: { in: [...ACTIVE_MOVEMENT_STATUSES] } }),
      orderBy: { updatedAt: "desc" },
      include: {
        site: { select: { name: true } },
        gateEvents: { select: { direction: true, status: true, decision: true, startedAt: true, completedAt: true, createdAt: true }, orderBy: { createdAt: "asc" } },
      },
      take: 1000,
    }),
    prisma.gateEvent.findMany({
      where: tenantWhere(tenantId, { status: { in: [...OPEN_GATE_STATUSES] } }),
      select: { vehicleId: true, status: true, direction: true, gate: { select: { name: true } } },
    }),
    prisma.gateEvent.findMany({
      where: tenantWhere(tenantId, { status: { in: ["COMPLETED", "DENIED"] as GateEventStatus[] } }),
      orderBy: { updatedAt: "desc" },
      distinct: ["vehicleId"],
      select: {
        id: true,
        vehicleId: true,
        completedAt: true,
        updatedAt: true,
        decision: true,
        _count: { select: { inspectionResults: true } },
        inspectionResults: { where: { outcome: "FAIL" as const }, select: { id: true } },
      },
    }),
    prisma.exception.findMany({
      where: tenantWhere(tenantId, { resolvedAt: null }),
      orderBy: { raisedAt: "desc" },
      take: 50,
      include: { vehicle: { select: { id: true, fleetNumber: true, registrationNumber: true } }, gateEvent: { select: { id: true, vehicleId: true } } },
    }),
    prisma.telematicsEvent.findMany({
      where: tenantWhere(tenantId, { recordedAt: { gte: new Date(now.getTime() - DAY) } }),
      orderBy: { recordedAt: "desc" },
      distinct: ["vehicleId"],
      select: { vehicleId: true, speedKmh: true, freshness: true, isSynthetic: true, recordedAt: true },
    }),
    prisma.gateEvent.findMany({
      where: tenantWhere(tenantId),
      orderBy: { createdAt: "desc" },
      take: 12,
      select: { id: true, createdAt: true, completedAt: true, direction: true, status: true, decision: true, vehicleId: true, gate: { select: { name: true } }, vehicle: { select: { fleetNumber: true, registrationNumber: true } } },
    }),
    prisma.movementAuthorisation.groupBy({
      by: ["driverId"],
      where: tenantWhere(tenantId, { createdAt: { gte: monthStart }, status: { in: ["IN_PROGRESS", "COMPLETED"] as MovementStatus[] } }),
      _count: { _all: true },
      orderBy: { driverId: "asc" },
    }),
  ]);

  const driverById = new Map(drivers.map((d) => [d.id, d]));
  const movementByVehicle = new Map<string, (typeof movements)[number]>();
  for (const m of movements) if (!movementByVehicle.has(m.vehicleId)) movementByVehicle.set(m.vehicleId, m);
  const gateByVehicle = new Map(openGateEvents.map((g) => [g.vehicleId, g]));
  const inspectionByVehicle = new Map(lastInspections.map((g) => [g.vehicleId, g]));
  const telemetryByVehicle = new Map(telemetry.map((t) => [t.vehicleId, t]));
  const exceptionsByVehicle = new Map<string, number>();
  for (const e of openExceptions) {
    const vid = e.vehicleId ?? e.gateEvent?.vehicleId;
    if (vid) exceptionsByVehicle.set(vid, (exceptionsByVehicle.get(vid) ?? 0) + 1);
  }
  const tripsByDriver = new Map(monthlyTrips.map((row) => [row.driverId, (row._count as { _all: number } | undefined)?._all ?? 0]));

  const vehicleViews: FleetVehicleView[] = vehicles.map((v) => {
    const { type, source } = resolveFleetType(v.bodyType, v.category);
    const anchors = anchorsFor(type);
    const movement = movementByVehicle.get(v.id) ?? null;
    const openGate = gateByVehicle.get(v.id) ?? null;
    const lastInspection = inspectionByVehicle.get(v.id) ?? null;
    const tele = telemetryByVehicle.get(v.id) ?? null;
    const exceptionCount = exceptionsByVehicle.get(v.id) ?? 0;
    const driverId = movement?.driverId ?? v.assignedDriverId ?? null;
    const driver = driverId ? driverById.get(driverId) ?? null : null;
    const overdue = movement ? isMovementOverdue(movement, cutoff) : false;
    const departureLeg = movement?.gateEvents.find((g) => g.status === "COMPLETED" && g.decision === "CLEARED") ?? null;
    const departedAt = departureLeg?.completedAt ?? null;

    // Status precedence: lockout/exception > at a gate > trip state > idle.
    let status: FleetStatus = "idle";
    let statusDetail = "No active trip";
    if (v.operationalStatus === "WORKSHOP_LOCKOUT" || v.operationalStatus === "SECURITY_LOCKOUT") {
      status = "issue";
      statusDetail = v.operationalStatus === "WORKSHOP_LOCKOUT" ? "Workshop lockout" : "Security lockout";
    } else if (exceptionCount > 0) {
      status = "issue";
      statusDetail = `${exceptionCount} open exception${exceptionCount === 1 ? "" : "s"}`;
    } else if (openGate) {
      status = "at_gate";
      statusDetail = `${openGate.direction === "EXIT" ? "Leaving" : "Arriving"} at ${openGate.gate.name}`;
    } else if (movement?.status === "IN_PROGRESS") {
      status = overdue ? "delayed" : "on_route";
      statusDetail = overdue ? "Past expected return" : "Trip in progress";
    } else if (movement) {
      status = "loading";
      statusDetail = movement.status === "APPROVED" ? "Approved, awaiting gate release" : "Awaiting approval";
    }

    const start = departedAt ?? movement?.expectedDepartureAt ?? null;
    const end = movement?.expectedReturnAt ?? null;
    let progress = 0;
    if (movement?.status === "IN_PROGRESS" && start && end && end > start) {
      progress = Math.min(1, Math.max(0, (now.getTime() - start.getTime()) / (end.getTime() - start.getTime())));
    } else if (movement?.status === "IN_PROGRESS") {
      progress = 0.5;
    }

    const checks: FleetCheck[] = [];
    const vehicleHref = `/admin/vehicles/${v.id}`;
    if (!driver) {
      checks.push({ key: "driver", anchor: "driver", name: "Driver assignment", icon: "user", state: "warn", value: "Unassigned", note: "Assign a licensed driver before the next trip", module: "Dispatch", href: "/admin/assignments" });
    } else {
      const licence = expiryState(driver.licenceExpiry, now, expiryWarningDays);
      checks.push({ key: "driver", anchor: "driver", name: "Driver licence", icon: "user", state: driver.status !== "ACTIVE" ? "fail" : licence, value: driver.licenceClass ? `Code ${driver.licenceClass}` : "Licence on file", note: driver.status !== "ACTIVE" ? `Driver ${driver.status.toLowerCase()}` : driver.licenceExpiry ? `Valid to ${fmt.date(driver.licenceExpiry)}` : "Licence expiry not recorded", module: "Drivers", href: `/admin/drivers/${driver.id}` });
    }
    const disc = expiryState(v.licenceDiscExpiry, now, expiryWarningDays);
    checks.push({ key: "disc", anchor: anchors.disc, name: "Licence disc", icon: "shield", state: disc, value: v.licenceDiscExpiry ? `to ${fmt.date(v.licenceDiscExpiry)}` : "Not recorded", note: disc === "fail" ? "Expired: vehicle may not be roadworthy" : disc === "warn" && v.licenceDiscExpiry ? "Renew before expiry" : v.licenceDiscExpiry ? "Vehicle licence current" : "Record the licence disc expiry", module: "Documents", href: vehicleHref });
    const roadworthy = expiryState(v.roadworthyExpiry, now, expiryWarningDays);
    checks.push({ key: "roadworthy", anchor: "frontWheel", name: "Roadworthy", icon: "gauge", state: roadworthy, value: v.roadworthyExpiry ? `to ${fmt.date(v.roadworthyExpiry)}` : "Not recorded", note: roadworthy === "fail" ? "Roadworthy certificate expired" : v.roadworthyExpiry ? "Certificate on file" : "Record the roadworthy expiry", module: "Documents", href: vehicleHref });
    const insurance = expiryState(v.insuranceExpiry, now, expiryWarningDays);
    checks.push({ key: "insurance", anchor: null, name: "Insurance", icon: "shield", state: insurance, value: v.insuranceExpiry ? `to ${fmt.date(v.insuranceExpiry)}` : "Not recorded", note: insurance === "fail" ? "Insurance expired" : v.insuranceExpiry ? "Cover on file" : "Record the insurance expiry", module: "Documents", href: vehicleHref });

    if (movement && type && FLEET_TYPES[type].group !== "bus" && FLEET_TYPES[type].group !== "passenger") {
      const sealRef = movement.sealOrContainerReference;
      checks.push({ key: "seal", anchor: anchors.seal, name: type === "tanker" ? "Valve seals" : type === "articulated" ? "Container seal" : "Cargo seal", icon: "seal", state: sealRef ? "ok" : "warn", value: sealRef ?? "No seal recorded", note: sealRef ? `Approved on ${movement.referenceCode}` : "No seal or container reference on the approved trip", module: "Cargo", href: `/admin/movements/${movement.id}` });
    }

    let serviceState: CheckState = "ok";
    let serviceValue = "Not scheduled";
    if (v.nextServiceDate) {
      serviceState = v.nextServiceDate < now ? "fail" : v.nextServiceDate.getTime() < now.getTime() + 14 * DAY ? "warn" : "ok";
      serviceValue = v.nextServiceDate < now ? "Overdue" : `Due ${fmt.date(v.nextServiceDate)}`;
    } else if (v.nextServiceOdometer != null && v.odometerReading != null) {
      const left = v.nextServiceOdometer - v.odometerReading;
      serviceState = left <= 0 ? "fail" : left < 1600 ? "warn" : "ok";
      serviceValue = left <= 0 ? "Overdue" : `Due in ${left.toLocaleString("en-ZA")} km`;
    } else {
      serviceState = "warn";
    }
    checks.push({ key: "service", anchor: anchors.service, name: "Service interval", icon: "settings", state: serviceState, value: serviceValue, note: serviceState === "warn" && serviceValue === "Not scheduled" ? "No next service date or odometer recorded" : "Maintenance schedule", module: "Fleet", href: vehicleHref });

    if (type && FLEET_TYPES[type].group === "passenger") {
      checks.push({ key: "tracker", anchor: anchors.tracker, name: "Tracker", icon: "pin", state: v.gpsStatus === "ACTIVE" ? "ok" : "warn", value: v.gpsStatus === "ACTIVE" ? "Active" : v.gpsStatus === "INACTIVE" ? "Inactive" : "No tracker linked", note: v.gpsProvider ? `Provider: ${v.gpsProvider}` : "No tracker integration configured", module: "Tracker", href: vehicleHref });
    }

    const failures = lastInspection?.inspectionResults.length ?? 0;
    const inspectedAt = lastInspection?.completedAt ?? lastInspection?.updatedAt ?? null;
    const inspectionAge = inspectedAt ? Math.floor((now.getTime() - inspectedAt.getTime()) / DAY) : null;
    checks.push({
      key: "inspection",
      anchor: "rearWheel",
      name: "Gate inspection",
      icon: "inspect",
      state: !lastInspection ? "warn" : failures > 0 || lastInspection.decision === "DENIED" ? "fail" : inspectionAge! > 14 ? "fail" : inspectionAge! > 7 ? "warn" : "ok",
      value: inspectedAt ? relativeDays(inspectedAt, now) : "None recorded",
      note: !lastInspection ? "No completed gate inspection yet" : failures > 0 ? `${failures} item${failures === 1 ? "" : "s"} failed at the last inspection` : lastInspection.decision === "DENIED" ? "Vehicle was denied at the gate" : `${lastInspection._count.inspectionResults} checklist items recorded`,
      module: "Inspections",
      href: lastInspection ? `/gate/events/${lastInspection.id}` : null,
    });
    if (exceptionCount > 0) {
      checks.push({ key: "exceptions", anchor: null, name: "Open exceptions", icon: "alert", state: "fail", value: `${exceptionCount} open`, note: "Resolve before the next release", module: "Gate Security", href: "/admin/reconciliations" });
    }

    const scored = checks.map((c) => (c.state === "ok" ? 1 : c.state === "warn" ? 0.5 : 0));
    const compliance = Math.round((scored.reduce((a: number, b: number) => a + b, 0) / scored.length) * 100);

    // Checkpoints come from the trip's real lifecycle, with real timestamps.
    const returnLeg = departureLeg ? movement!.gateEvents.find((g) => g !== departureLeg && g.direction !== departureLeg.direction) ?? null : null;
    const checkpoints: FleetCheckpoint[] = movement
      ? [
          { name: "Approved", state: movement.status === "SUBMITTED" ? "current" : "passed", time: movement.status === "SUBMITTED" ? "—" : fmt.hhmm(movement.updatedAt) },
          { name: "Gate out", state: departedAt ? "passed" : movement.status === "APPROVED" ? "current" : "", time: departedAt ? fmt.hhmm(departedAt) : fmt.hhmm(movement.expectedDepartureAt) },
          { name: "On trip", state: movement.status === "IN_PROGRESS" ? (returnLeg ? "passed" : "current") : "", time: movement.status === "IN_PROGRESS" ? `${Math.round(progress * 100)}%` : "—" },
          { name: "Gate in", state: returnLeg?.status === "COMPLETED" ? "passed" : returnLeg ? "current" : "", time: returnLeg?.completedAt ? fmt.hhmm(returnLeg.completedAt) : fmt.hhmm(movement.expectedReturnAt) },
        ]
      : [];

    const liveSpeed = tele && !tele.isSynthetic && tele.freshness === "FRESH" && tele.speedKmh != null ? Math.round(tele.speedKmh) : null;
    const telemetryLabel = !tele ? "No tracker data" : tele.isSynthetic ? "Synthetic tracker data" : tele.freshness === "FRESH" ? `Tracker · ${fmt.hhmm(tele.recordedAt)}` : `Tracker ${tele.freshness.toLowerCase()} · ${fmt.hhmm(tele.recordedAt)}`;

    return {
      id: v.id,
      code: v.fleetNumber ?? v.registrationNumber,
      model: [v.make, v.model].filter(Boolean).join(" ") || "Model not recorded",
      reg: v.registrationNumber,
      type,
      typeSource: source,
      color: type ? pickRenderColour(type, v.colour) : null,
      imageMediaId: v.imageMediaAssetId,
      status,
      statusDetail,
      driver: driver?.id ?? null,
      movement: movement ? { id: movement.id, ref: movement.referenceCode, status: movement.status, href: `/admin/movements/${movement.id}` } : null,
      cargo: movement?.approvedCargoSummary ?? movement?.purpose ?? v.department ?? "—",
      seal: movement?.sealOrContainerReference ?? "—",
      from: movement?.site.name ?? "Home depot",
      to: movement?.destination ?? (movement ? "Destination not recorded" : "—"),
      depart: departedAt ? fmt.hhmm(departedAt) : fmt.hhmm(movement?.expectedDepartureAt),
      eta: fmt.hhmm(movement?.expectedReturnAt),
      progress,
      hasTrip: movement?.status === "IN_PROGRESS",
      km: v.odometerReading,
      cap: v.carryingCapacityTonnes,
      compliance,
      checks,
      checkpoints,
      lastInspection: inspectedAt ? relativeDays(inspectedAt, now) : "None recorded",
      nextService: serviceValue,
      fuel: v.fuelLevelPercent != null ? Math.round(v.fuelLevelPercent) : null,
      speed: liveSpeed,
      telemetry: telemetryLabel,
      href: vehicleHref,
    };
  });

  const driverViews: Record<string, FleetDriverView> = {};
  for (const d of drivers) {
    const licenceState = d.status !== "ACTIVE" ? "fail" : expiryState(d.licenceExpiry, now, expiryWarningDays);
    const prdpApplies = d.pdpStatus !== "NOT_REQUIRED";
    driverViews[d.id] = {
      id: d.id,
      name: d.name,
      initials: initialsOf(d.name),
      photoMediaId: d.portraitMediaAssetId,
      employeeNo: d.employeeNumber ?? "—",
      phone: d.contactPhone,
      licence: d.licenceClass ? `Code ${d.licenceClass} licence` : "Licence class not recorded",
      licenceExpiry: d.licenceExpiry ? fmt.date(d.licenceExpiry) : "Not recorded",
      licenceState,
      prdp: prdpApplies ? (d.pdpExpiry ? fmt.date(d.pdpExpiry) : d.pdpStatus.toLowerCase()) : null,
      prdpState: !prdpApplies ? "ok" : d.pdpStatus === "VALID" ? expiryState(d.pdpExpiry, now, expiryWarningDays) : "fail",
      status: d.status,
      tripsMonth: tripsByDriver.get(d.id) ?? 0,
      joined: fmt.date(d.createdAt),
      depot: d.department ?? "No department",
      href: `/admin/drivers/${d.id}`,
    };
  }

  const vehicleCode = new Map(vehicleViews.map((v) => [v.id, v.code]));
  const alerts: FleetAlertView[] = openExceptions.slice(0, 8).map((e) => {
    const vid = e.vehicleId ?? e.gateEvent?.vehicleId ?? null;
    return {
      id: e.id,
      level: e.severity === "CRITICAL" || e.severity === "HIGH" ? "critical" : e.severity === "MEDIUM" ? "warning" : "info",
      vehicle: vid && vehicleCode.has(vid) ? vid : null,
      vehicleCode: (vid && vehicleCode.get(vid)) ?? e.vehicle?.registrationNumber ?? "—",
      title: e.violationType ? e.violationType.replaceAll("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase()) : `${e.severity.charAt(0)}${e.severity.slice(1).toLowerCase()} exception`,
      detail: e.description,
      time: relativeDays(e.raisedAt, now) === "Today" ? fmt.hhmm(e.raisedAt) : relativeDays(e.raisedAt, now),
      module: e.gateEventId ? "Gate Security" : "Tracker",
      href: e.gateEventId ? `/gate/events/${e.gateEventId}` : "/admin/reconciliations",
    };
  });

  const gateFeed: FleetGateEventView[] = recentGateEvents.map((g) => ({
    id: g.id,
    time: fmt.hhmm(g.completedAt ?? g.createdAt),
    vehicle: g.vehicleId,
    code: g.vehicle.fleetNumber ?? g.vehicle.registrationNumber,
    reg: g.vehicle.registrationNumber,
    gate: g.gate.name,
    type: g.direction === "EXIT" ? "out" : "in",
    result: g.decision === "DENIED" ? "Denied" : g.status === "COMPLETED" ? "Cleared" : g.status === "CLEARED" ? "Cleared, completing" : g.status === "CANCELLED" ? "Cancelled" : "In progress",
    href: `/gate/events/${g.id}`,
  }));

  const active = vehicleViews.filter((v) => ["on_route", "delayed", "at_gate", "loading"].includes(v.status)).length;
  const atGate = vehicleViews.filter((v) => v.status === "at_gate").length;
  const compliance = vehicleViews.length ? Math.round(vehicleViews.reduce((a, v) => a + v.compliance, 0) / vehicleViews.length) : 0;

  return {
    tenant: { name: tenant.name, demo: tenant.demoWorkspace },
    generatedAt: now.toISOString(),
    vehicles: vehicleViews,
    drivers: driverViews,
    alerts,
    alertsOpen: openExceptions.length,
    alertsCritical: openExceptions.filter((e) => e.severity === "CRITICAL" || e.severity === "HIGH").length,
    gateEvents: gateFeed,
    kpis: { active, total: vehicleViews.length, atGate, compliance },
  };
}

/** On-time returns per day: a completed trip is on time when its return leg completed within the late-return tolerance of its expected return. */
export async function getFleetPerformance(tenantId: string, range: "7d" | "30d" | "90d", now = new Date()): Promise<FleetPerformanceView> {
  const days = range === "7d" ? 7 : range === "30d" ? 30 : 90;
  const bucketDays = range === "90d" ? 7 : range === "30d" ? 3 : 1;
  const [tenant, toleranceMinutes] = await Promise.all([
    prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { timezone: true } }),
    getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.LATE_RETURN_TOLERANCE_MINUTES),
  ]);
  const fmt = makeFormatters(tenant.timezone || "Africa/Johannesburg");
  const start = new Date(now.getTime() - days * DAY);
  const completed = await prisma.movementAuthorisation.findMany({
    where: tenantWhere(tenantId, { status: "COMPLETED" as const, updatedAt: { gte: start } }),
    select: {
      expectedReturnAt: true,
      updatedAt: true,
      gateEvents: { where: { status: "COMPLETED" as const, decision: "CLEARED" as const }, orderBy: { completedAt: "desc" }, take: 1, select: { completedAt: true } },
    },
  });

  const buckets = Math.ceil(days / bucketDays);
  const labels: string[] = [];
  const trips = new Array<number>(buckets).fill(0);
  const onTimeCount = new Array<number>(buckets).fill(0);
  const measuredCount = new Array<number>(buckets).fill(0);
  for (let i = 0; i < buckets; i++) {
    const bucketStart = new Date(start.getTime() + i * bucketDays * DAY + DAY);
    labels.push(bucketDays === 1 ? fmt.weekday(bucketStart) : fmt.dayMonth(bucketStart));
  }
  for (const m of completed) {
    const returnedAt = m.gateEvents[0]?.completedAt ?? m.updatedAt;
    const index = Math.min(buckets - 1, Math.max(0, Math.floor((returnedAt.getTime() - start.getTime()) / (bucketDays * DAY))));
    trips[index]++;
    if (m.expectedReturnAt) {
      measuredCount[index]++;
      if (returnedAt.getTime() <= m.expectedReturnAt.getTime() + toleranceMinutes * 60_000) onTimeCount[index]++;
    }
  }
  return {
    labels,
    trips,
    onTime: measuredCount.map((n, i) => (n ? Math.round((onTimeCount[i] / n) * 100) : null)),
    measured: measuredCount.reduce((a, b) => a + b, 0),
  };
}
