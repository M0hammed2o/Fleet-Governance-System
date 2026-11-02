import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { resolveFleetType, type FleetTypeKey } from "@/lib/fleet-ui/vehicle-types";
import { DEMO_FUEL_EXAMPLES, DEMO_FUEL_TENANT_SLUG, SIMULATED_HIGH_CONSUMPTION, simulatedPricePerLitre } from "@/lib/fleet-demo/demo-fuel-assumptions";

/**
 * Estimated / simulated fuel overview for the demonstration tenant only (returns null otherwise).
 *
 *  - litres:   per completed trip, (departure − return fuel-gauge % recorded at the gates) × tank
 *              capacity; plus the clearly labelled demo high-consumption assumption
 *  - km:       reconciliation kmTravelled (gate odometer), by month of the return gate event
 *  - expected: the vehicle's rated L/100 km
 *  - rands:    litres × fictional monthly price — only when `includeCost` (financial roles); the cost
 *              fields are then omitted from the result, not merely hidden
 */
export async function getFleetFuelEstimate(tenantId: string, opts: { includeCost: boolean }, now = new Date()) {
  const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { slug: true, demoWorkspace: true } });
  if (!tenant?.demoWorkspace || tenant.slug !== DEMO_FUEL_TENANT_SLUG) return null;

  const DAY = 86_400_000;
  const tz = "Africa/Johannesburg";
  const from = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1) - 2 * 3_600_000);
  const since30 = now.getTime() - 30 * DAY;
  const scenarioSince = now.getTime() - SIMULATED_HIGH_CONSUMPTION.sinceDays * DAY;

  const trips = await prisma.$queryRaw<Array<{ vehicleId: string; month: string; at: Date; km: number; dep: number; ret: number }>>`
    select m."vehicleId" as "vehicleId", to_char(date_trunc('month', g."completedAt" at time zone ${tz}), 'YYYY-MM') as month, g."completedAt" as at,
           r."kmTravelled"::float as km, r."departureFuelPercent"::float as dep, r."returnFuelPercent"::float as ret
    from movement_authorisations m
    join gate_events g on g."movementAuthorisationId" = m.id and g.direction = 'ENTRY' and g.status = 'COMPLETED' and g.decision = 'CLEARED'
    join reconciliations r on r."movementAuthorisationId" = m.id
    where m."tenantId" = ${tenantId} and m.status = 'COMPLETED' and g."completedAt" >= ${from}
      and r."kmTravelled" > 0 and r."departureFuelPercent" is not null and r."returnFuelPercent" is not null`;
  const vehicles = await prisma.vehicle.findMany({
    where: tenantWhere(tenantId, { archivedAt: null }),
    select: { id: true, fleetNumber: true, registrationNumber: true, make: true, model: true, bodyType: true, category: true, fuelType: true, tankCapacityLitres: true, fuelConsumptionLper100km: true },
  });
  const byId = new Map(vehicles.map((v) => [v.id, v]));

  const months: string[] = [];
  for (let i = 11; i >= 0; i--) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    months.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`);
  }
  const monthAgg = new Map(months.map((m) => [m, { litres: 0, km: 0, cost: 0 }]));
  const veh30 = new Map<string, { litres: number; km: number; cost: number }>();

  for (const t of trips) {
    const v = byId.get(t.vehicleId);
    if (!v?.tankCapacityLitres) continue;
    const scenario = v.fleetNumber === SIMULATED_HIGH_CONSUMPTION.fleetNumber && t.at.getTime() >= scenarioSince ? SIMULATED_HIGH_CONSUMPTION.factor : 1;
    const litres = (Math.max(0, t.dep - t.ret) / 100) * v.tankCapacityLitres * scenario;
    const cost = litres * simulatedPricePerLitre(t.month, v.fuelType);
    const m = monthAgg.get(t.month);
    if (m) { m.litres += litres; m.km += t.km; m.cost += cost; }
    if (t.at.getTime() >= since30) {
      const a = veh30.get(v.id) ?? { litres: 0, km: 0, cost: 0 };
      a.litres += litres; a.km += t.km; a.cost += cost;
      veh30.set(v.id, a);
    }
  }

  const r1 = (n: number) => Math.round(n * 10) / 10;
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const money = <T extends object>(base: T, extra: Record<string, number | null>) => (opts.includeCost ? { ...base, ...extra } : base);
  const label = (ym: string) => new Date(`${ym}-15T00:00:00Z`).toLocaleDateString("en-ZA", { month: "short", year: "2-digit" });

  const monthly = months.map((ym, i) => {
    const m = monthAgg.get(ym)!;
    return money(
      { month: ym, label: i === months.length - 1 ? `${label(ym)} (MTD)` : label(ym), litres: Math.round(m.litres), km: Math.round(m.km) },
      { costZar: Math.round(m.cost), costPerKm: m.km ? r2(m.cost / m.km) : null },
    );
  });

  const perVehicle = vehicles.map((v) => {
    const a = veh30.get(v.id) ?? { litres: 0, km: 0, cost: 0 };
    const estimated = a.km >= 200 ? r1((a.litres / a.km) * 100) : null;
    const expected = v.fuelConsumptionLper100km ?? null;
    const variancePct = estimated != null && expected ? Math.round((estimated / expected - 1) * 100) : null;
    const type = resolveFleetType(v.bodyType, v.category).type;
    return {
      base: { id: v.id, code: v.fleetNumber ?? v.registrationNumber, model: [v.make, v.model].filter(Boolean).join(" "), litres30: Math.round(a.litres), km30: Math.round(a.km), estimatedLper100: estimated, expectedLper100: expected, variancePct, flagged: variancePct != null && variancePct > 15, simulatedScenario: v.fleetNumber === SIMULATED_HIGH_CONSUMPTION.fleetNumber },
      cost: a.cost, km: a.km, litres: a.litres, type, expected,
    };
  });

  const GROUPS: Array<{ key: string; label: string; types: FleetTypeKey[] }> = [
    { key: "trucks", label: "Trucks (articulated, box, tanker)", types: ["articulated", "box_truck", "tanker"] },
    { key: "bakkies", label: "Bakkies (single & double cab)", types: ["bakkie", "double_cab"] },
    { key: "sales", label: "Sales representatives' cars", types: ["sedan"] },
    { key: "company", label: "Company vehicles (SUV, minibus, van)", types: ["suv", "minibus", "panel_van"] },
  ];
  const groups = GROUPS.map((g) => {
    const of = perVehicle.filter((p) => p.type && g.types.includes(p.type));
    const km = of.reduce((s, p) => s + p.km, 0), litres = of.reduce((s, p) => s + p.litres, 0), cost = of.reduce((s, p) => s + p.cost, 0);
    const ratedKm = of.filter((p) => p.expected != null).reduce((s, p) => s + p.km, 0);
    const expected = ratedKm ? r1(of.reduce((s, p) => s + (p.expected ?? 0) * p.km, 0) / ratedKm) : null;
    return money(
      { key: g.key, label: g.label, vehicles: of.length, km30: Math.round(km), litres30: Math.round(litres), expectedLper100: expected, estimatedLper100: km ? r1((litres / km) * 100) : null },
      { costZar30: Math.round(cost), costPerKm: km ? r2(cost / km) : null },
    );
  }).filter((g) => g.vehicles > 0);

  const withCost = (p: (typeof perVehicle)[number]) => money(p.base, { costZar30: Math.round(p.cost), costPerKm: p.km ? r2(p.cost / p.km) : null });
  const topConsumers = perVehicle.filter((p) => p.litres > 0).sort((a, b) => b.litres - a.litres).slice(0, 6).map(withCost);
  const flagged = perVehicle.filter((p) => p.base.flagged).sort((a, b) => (b.base.variancePct ?? 0) - (a.base.variancePct ?? 0)).map(withCost);
  const examples = DEMO_FUEL_EXAMPLES.flatMap((e) => {
    const p = perVehicle.find((x) => x.base.code === e.fleetNumber);
    return p ? [{ label: e.label, ...withCost(p) }] : [];
  });

  const t30 = [...veh30.values()].reduce((s, a) => ({ litres: s.litres + a.litres, km: s.km + a.km, cost: s.cost + a.cost }), { litres: 0, km: 0, cost: 0 });
  const recent = months.slice(-3);

  return {
    estimated: true as const,
    includesCost: opts.includeCost,
    last30: money({ litres: Math.round(t30.litres), km: Math.round(t30.km) }, { costZar: Math.round(t30.cost), costPerKm: t30.km ? r2(t30.cost / t30.km) : null }),
    months: monthly,
    groups,
    topConsumers,
    flagged,
    examples,
    scenario: { code: SIMULATED_HIGH_CONSUMPTION.fleetNumber, note: SIMULATED_HIGH_CONSUMPTION.note },
    ...(opts.includeCost ? { prices: recent.map((ym) => ({ month: ym, label: label(ym), diesel: simulatedPricePerLitre(ym, "DIESEL"), petrol: simulatedPricePerLitre(ym, "PETROL") })) } : {}),
    definitions: {
      litres: "Estimated: fuel-gauge drop recorded at the departure and return gates × tank capacity, per completed trip.",
      expected: "Expected: the vehicle's rated consumption (L/100 km). Flagged when the 30-day estimate is more than 15% above it (vehicles with at least 200 km).",
      ...(opts.includeCost ? { cost: "Simulated: estimated litres × fictional monthly South African pump prices (not official prices, not actual spending)." } : {}),
    },
  };
}

export type FleetFuelEstimate = NonNullable<Awaited<ReturnType<typeof getFleetFuelEstimate>>>;
