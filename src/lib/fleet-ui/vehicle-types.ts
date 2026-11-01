/**
 * Vehicle body types for the fleet UI (approved v0.3 design): which render,
 * hotspots and governance checks a vehicle gets. Pure — shared by the server
 * mapping layer and the client.
 */

export type FleetTypeKey =
  | "articulated"
  | "box_truck"
  | "tanker"
  | "bakkie"
  | "double_cab"
  | "panel_van"
  | "minibus"
  | "sedan"
  | "suv";

export type FleetTypeGroup = "heavy" | "light" | "van" | "bus" | "passenger";

export interface FleetTypeInfo {
  label: string;
  short: string;
  group: FleetTypeGroup;
  /** Typical overall length for the category, shown as "typical" — not a measurement of this vehicle. */
  typicalLength: string;
  typicalAxles: number;
  focus: [string, string];
}

// Labels, groups and focus names from the approved v0.3 handover (demo-data.js `types`).
export const FLEET_TYPES: Record<FleetTypeKey, FleetTypeInfo> = {
  articulated: { label: "Articulated truck", short: "Articulated", group: "heavy", typicalLength: "16.5 m", typicalAxles: 6, focus: ["Cab", "Trailer"] },
  box_truck: { label: "Box / delivery truck", short: "Box truck", group: "heavy", typicalLength: "10.4 m", typicalAxles: 3, focus: ["Cab", "Body"] },
  tanker: { label: "Tanker (specialised)", short: "Tanker", group: "heavy", typicalLength: "10.2 m", typicalAxles: 3, focus: ["Cab", "Tank"] },
  bakkie: { label: "Bakkie (single cab)", short: "Bakkie", group: "light", typicalLength: "5.3 m", typicalAxles: 2, focus: ["Front", "Load bin"] },
  double_cab: { label: "Double-cab bakkie", short: "Double cab", group: "light", typicalLength: "5.3 m", typicalAxles: 2, focus: ["Front", "Load bin"] },
  panel_van: { label: "Panel / delivery van", short: "Panel van", group: "van", typicalLength: "5.9 m", typicalAxles: 2, focus: ["Front", "Cargo"] },
  minibus: { label: "Minibus (passenger)", short: "Minibus", group: "bus", typicalLength: "5.4 m", typicalAxles: 2, focus: ["Front", "Rear"] },
  sedan: { label: "Passenger car / sedan", short: "Sedan", group: "passenger", typicalLength: "4.7 m", typicalAxles: 2, focus: ["Front", "Rear"] },
  suv: { label: "SUV", short: "SUV", group: "passenger", typicalLength: "4.8 m", typicalAxles: 2, focus: ["Front", "Rear"] },
};

export const FLEET_TYPE_ORDER: FleetTypeKey[] = ["articulated", "box_truck", "tanker", "bakkie", "double_cab", "panel_van", "minibus", "sedan", "suv"];

export type VehicleBodyTypeValue =
  | "ARTICULATED_TRUCK"
  | "BOX_TRUCK"
  | "TANKER"
  | "SINGLE_CAB_BAKKIE"
  | "DOUBLE_CAB_BAKKIE"
  | "PANEL_VAN"
  | "MINIBUS"
  | "SEDAN"
  | "SUV";

const BODY_TYPE_TO_KEY: Record<VehicleBodyTypeValue, FleetTypeKey> = {
  ARTICULATED_TRUCK: "articulated",
  BOX_TRUCK: "box_truck",
  TANKER: "tanker",
  SINGLE_CAB_BAKKIE: "bakkie",
  DOUBLE_CAB_BAKKIE: "double_cab",
  PANEL_VAN: "panel_van",
  MINIBUS: "minibus",
  SEDAN: "sedan",
  SUV: "suv",
};

/**
 * Best-effort mapping when a vehicle has no explicit body type. Only
 * categories that unambiguously imply a body shape map; anything else
 * (plant, other, custom) returns null and the UI shows "Body type not set"
 * rather than guessing a wrong silhouette.
 */
const CATEGORY_TO_KEY: Partial<Record<string, FleetTypeKey>> = {
  TRUCK: "box_truck",
  TRUCK_DUAL_REAR_WHEEL: "box_truck",
  BAKKIE_PICKUP: "bakkie",
  VAN: "panel_van",
  LIGHT_COMMERCIAL: "panel_van",
  PASSENGER: "sedan",
  SALES_REPRESENTATIVE: "sedan",
};

export function resolveFleetType(bodyType: string | null | undefined, category: string): { type: FleetTypeKey | null; source: "set" | "derived" | "unknown" } {
  if (bodyType && bodyType in BODY_TYPE_TO_KEY) return { type: BODY_TYPE_TO_KEY[bodyType as VehicleBodyTypeValue], source: "set" };
  const derived = CATEGORY_TO_KEY[category];
  return derived ? { type: derived, source: "derived" } : { type: null, source: "unknown" };
}

/** Render colours that exist in public/fleet-ui/vehicles for each type (file name = <type>-<hex>.webp). */
export const RENDER_COLOURS: Record<FleetTypeKey, string[]> = {
  articulated: ["ff5b14", "1f4fd1", "c8102e", "0e6b57"],
  box_truck: ["f4f5f6", "1f4fd1", "f2b705"],
  tanker: ["d9dde2"],
  bakkie: ["f4f5f6", "b8bdc4"],
  double_cab: ["f4f5f6", "5b6068", "ff5b14"],
  panel_van: ["f4f5f6", "b8bdc4"],
  minibus: ["f4f5f6"],
  sedan: ["b8bdc4", "1b1c1f"],
  suv: ["f4f5f6", "1b1c1f"],
};

const NAMED_COLOURS: Record<string, string> = {
  white: "f4f5f6", silver: "b8bdc4", grey: "5b6068", gray: "5b6068", charcoal: "5b6068", black: "1b1c1f",
  blue: "1f4fd1", navy: "1f4fd1", red: "c8102e", maroon: "c8102e", green: "0e6b57", orange: "ff5b14", yellow: "f2b705",
};

function rgb(hex: string): [number, number, number] {
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

/** Closest available render for the vehicle's recorded colour (free text, e.g. "White" or "#1F4FD1"). */
export function pickRenderColour(type: FleetTypeKey, colour: string | null | undefined): string {
  const options = RENDER_COLOURS[type];
  const text = (colour ?? "").trim().toLowerCase();
  const hexMatch = /^#?([0-9a-f]{6})$/.exec(text);
  const target = hexMatch?.[1] ?? Object.entries(NAMED_COLOURS).find(([name]) => text.includes(name))?.[1];
  if (!target) return options[0];
  const [r, g, b] = rgb(target);
  let best = options[0];
  let bestDistance = Infinity;
  for (const option of options) {
    const [r2, g2, b2] = rgb(option);
    const distance = (r - r2) ** 2 + (g - g2) ** 2 + (b - b2) ** 2;
    if (distance < bestDistance) {
      best = option;
      bestDistance = distance;
    }
  }
  return best;
}
