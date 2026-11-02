/**
 * Demo-only fuel assumptions for the simulated "GenBridge Logistics & Field Services — Demo" tenant.
 *
 * The app has no fuel-transaction or fuel-price records, so the dashboard's fuel overview for this
 * tenant is an ESTIMATE: litres come from the fuel-gauge readings recorded at the departure and return
 * gates × tank capacity, and rands come from the fictional prices below. Nothing here is real data,
 * nothing here is stored, and the estimate is only produced for this demonstration tenant.
 */

export const DEMO_FUEL_TENANT_SLUG = "genbridge-logistics-demo";

/** Fictional South African pump prices (R per litre), by month. Not official prices. */
export const SIMULATED_FUEL_PRICES_ZAR: Record<string, { diesel: number; petrol: number }> = {
  "2025-11": { diesel: 20.86, petrol: 21.62 },
  "2025-12": { diesel: 20.41, petrol: 21.18 },
  "2026-01": { diesel: 20.12, petrol: 20.95 },
  "2026-02": { diesel: 20.37, petrol: 21.24 },
  "2026-03": { diesel: 20.95, petrol: 21.71 },
  "2026-04": { diesel: 21.48, petrol: 22.09 },
  "2026-05": { diesel: 21.22, petrol: 21.88 },
  "2026-06": { diesel: 20.79, petrol: 21.53 },
  "2026-07": { diesel: 20.58, petrol: 21.36 },
  "2026-08": { diesel: 20.93, petrol: 21.67 },
  "2026-09": { diesel: 21.31, petrol: 21.98 },
  "2026-10": { diesel: 21.06, petrol: 21.80 },
  "2026-11": { diesel: 20.84, petrol: 21.59 },
};
const LATEST_PRICE = SIMULATED_FUEL_PRICES_ZAR["2026-11"];

export function simulatedPricePerLitre(month: string, fuelType: string | null): number {
  const p = SIMULATED_FUEL_PRICES_ZAR[month] ?? LATEST_PRICE;
  return fuelType === "PETROL" ? p.petrol : p.diesel;
}

/** The three customer-demo examples, shown with their own 30-day fuel line on the dashboard. */
export const DEMO_FUEL_EXAMPLES = [
  { fleetNumber: "GLF-001", label: "Example A · Truck" },
  { fleetNumber: "GLF-034", label: "Example B · Sales car" },
  { fleetNumber: "GLF-022", label: "Example C · Company bakkie" },
] as const;

/**
 * Simulated high-consumption scenario: a separate demo assumption layered on the estimate, so the
 * recorded trip history and gate readings stay exactly as seeded. From `sinceDays` ago the estimate
 * for this vehicle is multiplied by `factor`.
 */
export const SIMULATED_HIGH_CONSUMPTION = {
  fleetNumber: "GLF-001",
  factor: 1.27,
  sinceDays: 45,
  note: "Simulated scenario (demo assumption): estimated use raised 27% for the last 45 days to show how an unusually thirsty truck is flagged — in practice a prompt to check for fuel loss, idling or a mechanical fault.",
} as const;
