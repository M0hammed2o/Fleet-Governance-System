import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { getGovernanceSettingValue, GOVERNANCE_SETTING_KEYS } from "@/lib/repositories/governance-settings-repository";
import { resolveFleetType, FLEET_TYPE_ORDER, FLEET_TYPES, type FleetTypeKey } from "@/lib/fleet-ui/vehicle-types";

/**
 * Twelve-month operational trends. Every number is an aggregate over stored
 * records, defined here once (and in docs/UI_INTEGRATION_REPORT.md):
 *
 *  - trips:        completed movements, by month of their return gate event
 *  - km:           Σ reconciliation.kmTravelled (return − departure odometer
 *                  readings recorded at the gate), same month basis
 *  - utilisation:  vehicle-working-days with ≥1 cleared departure ÷
 *                  (vehicles in the fleet × weekdays in the month)
 *  - downtimeDays: Σ (return − departure) of completed MAINTENANCE movements
 *                  ending in the month (days, 1 dp)
 *  - exceptions:   gate exceptions raised in the month
 *
 * No cost metric: the schema has no fuel-transaction or maintenance-cost
 * amounts, so cost trends are not reported.
 */
export async function getFleetTrends(tenantId: string, now = new Date()) {
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1) - 2 * 3_600_000);
  const tz = "Africa/Johannesburg";
  const [expiryWarningDays] = await Promise.all([getGovernanceSettingValue(tenantId, GOVERNANCE_SETTING_KEYS.DOCUMENT_EXPIRY_WARNING_DAYS)]);

  const monthly = await prisma.$queryRaw<Array<{ month: string; trips: bigint; km: bigint | null }>>`
    select to_char(date_trunc('month', g."completedAt" at time zone ${tz}), 'YYYY-MM') as month, count(*) as trips, sum(r."kmTravelled") as km
    from movement_authorisations m
    join gate_events g on g."movementAuthorisationId" = m.id and g.direction = 'ENTRY' and g.status = 'COMPLETED' and g.decision = 'CLEARED'
    left join reconciliations r on r."movementAuthorisationId" = m.id
    where m."tenantId" = ${tenantId} and m.status = 'COMPLETED' and g."completedAt" >= ${from}
    group by 1 order by 1`;
  const activeDays = await prisma.$queryRaw<Array<{ month: string; vehicle_days: bigint }>>`
    select to_char(date_trunc('month', d.day), 'YYYY-MM') as month, count(*) as vehicle_days from (
      select distinct g."vehicleId", date_trunc('day', g."completedAt" at time zone ${tz}) as day
      from gate_events g where g."tenantId" = ${tenantId} and g.direction = 'EXIT' and g.decision = 'CLEARED' and g."completedAt" >= ${from}
    ) d group by 1 order by 1`;
  const downtime = await prisma.$queryRaw<Array<{ month: string; days: number | null }>>`
    select to_char(date_trunc('month', i."completedAt" at time zone ${tz}), 'YYYY-MM') as month,
           sum(extract(epoch from (i."completedAt" - o."completedAt")) / 86400.0)::float as days
    from movement_authorisations m
    join gate_events o on o."movementAuthorisationId" = m.id and o.direction = 'EXIT' and o.decision = 'CLEARED'
    join gate_events i on i."movementAuthorisationId" = m.id and i.direction = 'ENTRY' and i.decision = 'CLEARED' and i.status = 'COMPLETED'
    where m."tenantId" = ${tenantId} and m."movementType" = 'MAINTENANCE' and m.status = 'COMPLETED' and i."completedAt" >= ${from}
    group by 1 order by 1`;
  const exceptions = await prisma.$queryRaw<Array<{ month: string; n: bigint }>>`
    select to_char(date_trunc('month', e."raisedAt" at time zone ${tz}), 'YYYY-MM') as month, count(*) as n
    from exceptions e where e."tenantId" = ${tenantId} and e."raisedAt" >= ${from} group by 1 order by 1`;
  const perVehicle30 = await prisma.$queryRaw<Array<{ vehicleId: string; km: bigint | null; trips: bigint; days: bigint }>>`
    select m."vehicleId" as "vehicleId", sum(r."kmTravelled") as km, count(*) as trips,
           count(distinct date_trunc('day', g."completedAt" at time zone ${tz})) as days
    from movement_authorisations m
    join gate_events g on g."movementAuthorisationId" = m.id and g.direction = 'ENTRY' and g.status = 'COMPLETED' and g.decision = 'CLEARED'
    left join reconciliations r on r."movementAuthorisationId" = m.id
    where m."tenantId" = ${tenantId} and m.status = 'COMPLETED' and g."completedAt" >= ${new Date(now.getTime() - 30 * 86_400_000)}
    group by 1`;
  const lastInspection = await prisma.$queryRaw<Array<{ vehicleId: string; at: Date }>>`
    select g."vehicleId" as "vehicleId", max(g."completedAt") as at from gate_events g
    where g."tenantId" = ${tenantId} and g.status in ('COMPLETED', 'DENIED') group by 1`;

  const vehicles = await prisma.vehicle.findMany({
    where: tenantWhere(tenantId, { archivedAt: null, operationalStatus: { not: "DECOMMISSIONED" as const } }),
    select: { id: true, fleetNumber: true, registrationNumber: true, make: true, model: true, bodyType: true, category: true, operationalStatus: true, nextServiceDate: true, nextServiceOdometer: true, odometerReading: true, licenceDiscExpiry: true, roadworthyExpiry: true, insuranceExpiry: true },
  });
  const fleetSize = vehicles.length;

  // month buckets
  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const weekdays = (ym: string) => {
    const [y, m] = ym.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const cap = ym === months[months.length - 1] ? Math.min(last, Number(new Date(now.getTime() + 2 * 3_600_000).toISOString().slice(8, 10))) : last;
    let n = 0;
    for (let d = 1; d <= cap; d++) { const w = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); if (w !== 0 && w !== 6) n++; }
    return Math.max(1, n);
  };
  const byMonth = <T extends { month: string }>(rows: T[]) => new Map(rows.map((r) => [r.month, r]));
  const mTrips = byMonth(monthly), mDays = byMonth(activeDays), mDown = byMonth(downtime), mEx = byMonth(exceptions);
  const label = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-ZA", { month: "short", year: "2-digit" });
  const series = months.map((ym) => ({
    month: ym,
    label: ym === months[months.length - 1] ? `${label(ym)} (MTD)` : label(ym),
    trips: Number(mTrips.get(ym)?.trips ?? 0),
    km: Number(mTrips.get(ym)?.km ?? 0),
    utilisation: fleetSize ? Math.round((Number(mDays.get(ym)?.vehicle_days ?? 0) / (fleetSize * weekdays(ym))) * 1000) / 10 : 0,
    downtimeDays: Math.round((mDown.get(ym)?.days ?? 0) * 10) / 10,
    exceptions: Number(mEx.get(ym)?.n ?? 0),
  }));

  const DAY = 86_400_000;
  const inspected = new Map(lastInspection.map((r) => [r.vehicleId, r.at]));
  const usage = new Map(perVehicle30.map((r) => [r.vehicleId, { km: Number(r.km ?? 0), trips: Number(r.trips), days: Number(r.days) }]));
  const label2 = (v: (typeof vehicles)[number]) => ({ id: v.id, code: v.fleetNumber ?? v.registrationNumber, reg: v.registrationNumber, model: [v.make, v.model].filter(Boolean).join(" ") });

  const maintenanceDue = vehicles
    .filter((v) => v.operationalStatus === "WORKSHOP_LOCKOUT" || (v.nextServiceDate && v.nextServiceDate.getTime() < now.getTime() + 14 * DAY) || (v.nextServiceOdometer != null && v.odometerReading != null && v.odometerReading >= v.nextServiceOdometer - 1000))
    .map((v) => ({ ...label2(v), reason: v.operationalStatus === "WORKSHOP_LOCKOUT" ? "In workshop (lockout)" : v.nextServiceDate && v.nextServiceDate < now ? "Service overdue" : "Service due within 14 days / 1 000 km" }));
  const overdueInspections = vehicles
    .map((v) => ({ v, at: inspected.get(v.id) ?? null }))
    .filter(({ at }) => !at || now.getTime() - at.getTime() > 14 * DAY)
    .map(({ v, at }) => ({ ...label2(v), lastInspection: at?.toISOString() ?? null }));
  const expiring = vehicles.flatMap((v) => (
    [["Licence disc", v.licenceDiscExpiry], ["Roadworthy", v.roadworthyExpiry], ["Insurance", v.insuranceExpiry]] as const
  ).filter(([, d]) => d && d.getTime() < now.getTime() + expiryWarningDays * DAY).map(([doc, d]) => ({ ...label2(v), document: doc, expiry: d!.toISOString(), expired: d!.getTime() < now.getTime() })));
  const highUtilisation = vehicles
    .map((v) => ({ ...label2(v), ...(usage.get(v.id) ?? { km: 0, trips: 0, days: 0 }) }))
    .sort((a, b) => b.km - a.km)
    .slice(0, 6);

  const mix = FLEET_TYPE_ORDER.map((type) => {
    const of = vehicles.filter((v) => resolveFleetType(v.bodyType, v.category).type === type);
    return { type, label: FLEET_TYPES[type as FleetTypeKey].short, vehicles: of.length, km30: of.reduce((a, v) => a + (usage.get(v.id)?.km ?? 0), 0), trips30: of.reduce((a, v) => a + (usage.get(v.id)?.trips ?? 0), 0) };
  }).filter((r) => r.vehicles > 0);

  const scenarios = await prisma.movementAuthorisation.findMany({
    where: tenantWhere(tenantId, { status: "IN_PROGRESS" as const, purpose: { startsWith: "Scenario" } }),
    select: { id: true, vehicleId: true, referenceCode: true, purpose: true, destination: true },
    orderBy: { purpose: "asc" },
  });

  const totals = series.reduce((a, s) => ({ trips: a.trips + s.trips, km: a.km + s.km, downtimeDays: a.downtimeDays + s.downtimeDays, exceptions: a.exceptions + s.exceptions }), { trips: 0, km: 0, downtimeDays: 0, exceptions: 0 });
  return {
    months: series,
    totals: { ...totals, downtimeDays: Math.round(totals.downtimeDays * 10) / 10, avgUtilisation: series.length ? Math.round((series.reduce((a, s) => a + s.utilisation, 0) / series.length) * 10) / 10 : 0 },
    fleetSize,
    maintenanceDue,
    overdueInspections,
    expiring,
    highUtilisation,
    mix,
    scenarios: scenarios.map((s) => ({ ...s, label: (s.purpose ?? "").split(":")[0] })),
    definitions: {
      km: "Odometer distance recorded at the departure and return gates (reconciliation), completed trips, by return month.",
      utilisation: "Vehicle-days with at least one cleared departure, divided by fleet size × weekdays in the month.",
      downtime: "Time between gate-out and gate-in of completed workshop (MAINTENANCE) trips, by return month.",
      inspections: "Overdue = no completed gate inspection in the last 14 days.",
    },
  };
}
