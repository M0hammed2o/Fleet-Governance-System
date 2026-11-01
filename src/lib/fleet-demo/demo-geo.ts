/**
 * Geography for the simulated demo fleet. Pure — used by the demo seed and by
 * the Fleet Map's offline basemap.
 *
 * Coordinates are approximate town/suburb centres. Corridors are ILLUSTRATIVE
 * PATHS: straight segments between towns along the named national route, not
 * road-snapped geometry. Distances are typical road distances (km) for
 * planning, rounded; they are not routing-engine output.
 */

export type LatLng = [number, number];

export const PLACES = {
  durbanDepot: { name: "Durban: Bayhead Depot", at: [-29.886, 31.012] as LatLng },
  durban: { name: "Durban CBD", at: [-29.858, 31.029] as LatLng },
  prospecton: { name: "Prospecton (workshop)", at: [-29.958, 30.945] as LatLng },
  isipingo: { name: "Isipingo", at: [-29.99, 30.931] as LatLng },
  amanzimtoti: { name: "Amanzimtoti", at: [-30.05, 30.88] as LatLng },
  pinetown: { name: "Pinetown", at: [-29.817, 30.857] as LatLng },
  westville: { name: "Westville", at: [-29.833, 30.926] as LatLng },
  umhlanga: { name: "Umhlanga", at: [-29.726, 31.085] as LatLng },
  kingShaka: { name: "King Shaka Airport", at: [-29.611, 31.115] as LatLng },
  ballito: { name: "Ballito", at: [-29.539, 31.214] as LatLng },
  kwadukuza: { name: "KwaDukuza", at: [-29.338, 31.29] as LatLng },
  empangeni: { name: "Empangeni", at: [-28.762, 31.893] as LatLng },
  richardsBay: { name: "Richards Bay", at: [-28.783, 32.038] as LatLng },
  pmb: { name: "Pietermaritzburg", at: [-29.601, 30.379] as LatLng },
  pmbYard: { name: "Pietermaritzburg: Willowton Yard", at: [-29.582, 30.393] as LatLng },
  howick: { name: "Howick", at: [-29.477, 30.233] as LatLng },
  mooiRiver: { name: "Mooi River", at: [-29.211, 29.995] as LatLng },
  estcourt: { name: "Estcourt", at: [-29.01, 29.87] as LatLng },
  ladysmith: { name: "Ladysmith", at: [-28.56, 29.781] as LatLng },
  dundee: { name: "Dundee", at: [-28.168, 30.231] as LatLng },
  newcastle: { name: "Newcastle", at: [-27.758, 29.931] as LatLng },
  harrismith: { name: "Harrismith", at: [-28.272, 29.13] as LatLng },
  villiers: { name: "Villiers", at: [-27.03, 28.6] as LatLng },
  heidelberg: { name: "Heidelberg", at: [-26.505, 28.358] as LatLng },
  jhbDepot: { name: "Johannesburg: City Deep DC", at: [-26.226, 28.072] as LatLng },
  johannesburg: { name: "Johannesburg", at: [-26.204, 28.047] as LatLng },
  midrand: { name: "Midrand", at: [-25.999, 28.126] as LatLng },
  pretoria: { name: "Pretoria", at: [-25.746, 28.188] as LatLng },
  kroonstad: { name: "Kroonstad", at: [-27.65, 27.234] as LatLng },
  bloemfontein: { name: "Bloemfontein", at: [-29.085, 26.159] as LatLng },
  colesberg: { name: "Colesberg", at: [-30.719, 25.097] as LatLng },
  beaufortWest: { name: "Beaufort West", at: [-32.357, 22.583] as LatLng },
  laingsburg: { name: "Laingsburg", at: [-33.196, 20.859] as LatLng },
  worcester: { name: "Worcester", at: [-33.646, 19.448] as LatLng },
  paarl: { name: "Paarl", at: [-33.734, 18.962] as LatLng },
  capeTown: { name: "Cape Town: Epping", at: [-33.93, 18.53] as LatLng },
} as const;

export type PlaceKey = keyof typeof PLACES;

export interface Corridor {
  key: string;
  label: string;
  /** Typical one-way road distance in km. */
  km: number;
  via: PlaceKey[];
}

// Each corridor lists the towns an illustrative path passes, in order.
export const CORRIDORS: Record<string, Corridor> = {
  dbnJhb: { key: "dbnJhb", label: "Durban → Johannesburg (N3, illustrative)", km: 570, via: ["durbanDepot", "pinetown", "pmb", "howick", "mooiRiver", "estcourt", "ladysmith", "harrismith", "villiers", "heidelberg", "jhbDepot"] },
  dbnRb: { key: "dbnRb", label: "Durban → Richards Bay (N2, illustrative)", km: 175, via: ["durbanDepot", "umhlanga", "ballito", "kwadukuza", "empangeni", "richardsBay"] },
  dbnNewcastle: { key: "dbnNewcastle", label: "Durban → Newcastle (N3/N11, illustrative)", km: 300, via: ["durbanDepot", "pinetown", "pmb", "mooiRiver", "estcourt", "ladysmith", "newcastle"] },
  dbnPmb: { key: "dbnPmb", label: "Durban → Pietermaritzburg (N3, illustrative)", km: 80, via: ["durbanDepot", "pinetown", "pmb"] },
  jhbPta: { key: "jhbPta", label: "Johannesburg → Pretoria (N1, illustrative)", km: 60, via: ["jhbDepot", "johannesburg", "midrand", "pretoria"] },
  jhbNewcastle: { key: "jhbNewcastle", label: "Johannesburg → Newcastle (N3/N11, illustrative)", km: 300, via: ["jhbDepot", "heidelberg", "villiers", "newcastle"] },
  jhbCpt: { key: "jhbCpt", label: "Johannesburg → Cape Town (N1, illustrative)", km: 1400, via: ["jhbDepot", "kroonstad", "bloemfontein", "colesberg", "beaufortWest", "laingsburg", "worcester", "paarl", "capeTown"] },
  dbnBallito: { key: "dbnBallito", label: "Durban → Ballito (N2, illustrative)", km: 45, via: ["durbanDepot", "umhlanga", "ballito"] },
  dbnSouth: { key: "dbnSouth", label: "Durban → Amanzimtoti (N2, illustrative)", km: 32, via: ["durbanDepot", "isipingo", "amanzimtoti"] },
  dbnWorkshop: { key: "dbnWorkshop", label: "Depot → Prospecton workshop (illustrative)", km: 14, via: ["durbanDepot", "prospecton"] },
  dbnAirport: { key: "dbnAirport", label: "Depot → King Shaka Airport shuttle (illustrative)", km: 42, via: ["durbanDepot", "umhlanga", "kingShaka"] },
  pmbLocal: { key: "pmbLocal", label: "Pietermaritzburg → Howick (illustrative)", km: 26, via: ["pmbYard", "howick"] },
};

const R = 6371;
const rad = (d: number) => (d * Math.PI) / 180;
export function haversineKm(a: LatLng, b: LatLng): number {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Point at fraction f (0..1) along a polyline, by straight-line length. */
export function pointAlong(path: LatLng[], f: number): LatLng {
  if (path.length === 1 || f <= 0) return path[0];
  if (f >= 1) return path[path.length - 1];
  const seg = path.slice(1).map((p, i) => haversineKm(path[i], p));
  const total = seg.reduce((a, b) => a + b, 0);
  let target = f * total;
  for (let i = 0; i < seg.length; i++) {
    if (target <= seg[i]) {
      const t = seg[i] === 0 ? 0 : target / seg[i];
      return [path[i][0] + (path[i + 1][0] - path[i][0]) * t, path[i][1] + (path[i + 1][1] - path[i][1]) * t];
    }
    target -= seg[i];
  }
  return path[path.length - 1];
}

export function corridorPath(c: Corridor, reverse = false): LatLng[] {
  const pts = c.via.map((k) => PLACES[k].at);
  return reverse ? [...pts].reverse() : pts;
}

/** Heading in degrees from a to b (0 = north). */
export function headingDeg(a: LatLng, b: LatLng): number {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
