import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import bcrypt from "bcryptjs";
import sharp from "sharp";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, Prisma } from "../../generated/prisma/client";
import { assertPilotDatabaseSafety } from "../pilot/pilot-safety";
import { CORRIDORS, PLACES, corridorPath, haversineKm, headingDeg, pointAlong, type LatLng, type PlaceKey } from "./demo-geo";

/**
 * "GenBridge Logistics & Field Services — Demo": a SIMULATED tenant with
 * twelve months of fictional operations, for customer demonstrations.
 *
 * - Every company, person, registration, customer, route and reading here is
 *   fictional. The tenant is flagged demoWorkspace (the UI labels it), user
 *   emails use the non-deliverable example.test domain, audit entries carry
 *   "SIMULATED" in their reason, and telematics points are isSynthetic.
 * - Deterministic: a fixed-seed PRNG and stable ids, so a re-run reproduces
 *   the same tenant (anchored to the day it is run, so history ends "now").
 * - Safety: loopback databases only, never production, and reset deletes
 *   exactly this tenant after checking its fixed identity. Nothing else in
 *   the database is read for writing or changed (role permissions are copied
 *   from the local role-template tenant without expansion).
 * - Integrity: one timeline per vehicle (no overlapping trips), one driver
 *   per vehicle at a time (effective-dated assignments, relief drivers only
 *   when free), monotonic odometers, fuel only falls during a trip, every
 *   completed trip has a cleared departure and return gate event with a full
 *   checklist, and verifyGenBridgeDemo() re-checks all of it from the DB.
 */

export const GB_DEMO = {
  tenantId: "demo-genbridge-lfs-v1",
  slug: "genbridge-logistics-demo",
  name: "GenBridge Logistics & Field Services — Demo",
  emailDomain: "genbridge-demo.example.test",
};
const SIM = "SIMULATED DEMO HISTORY";
const STORAGE_LOCAL_PATH = process.env.STORAGE_LOCAL_PATH || "./.data/media";
const PORTRAIT_DIR = path.resolve(process.cwd(), "prisma/demo-assets/driver-portraits");
const MIN = 60_000;
const H = 60 * MIN;
const DAY = 24 * H;
const TOLERANCE_MIN = 30; // matches the default late-return tolerance

export function createGenBridgeDemoClient(databaseUrl = process.env.DATABASE_URL): PrismaClient {
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  assertPilotDatabaseSafety(databaseUrl);
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: databaseUrl }) });
}

const gid = (kind: string, suffix: string | number) => `gbd-${kind}-${suffix}`;
export const gbEmail = (local: string) => `${local}@${GB_DEMO.emailDomain}`;

/* ---------------- deterministic randomness ---------------- */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- people ---------------- */
const PORTRAIT_NAMES = ["Sipho Ndlovu", "Ayesha Naidoo", "Pieter van Wyk", "Thandi Mokoena", "Rajesh Pillay", "Lungelo Dlamini", "Johan Botha", "Nomvula Khumalo", "Kagiso Molefe", "Fatima Essop", "Bongani Zulu", "Anele Mthembu", "Ruan Pretorius", "Zanele Mahlangu", "Yusuf Adams", "Lerato Sithole", "Craig Jacobs", "Priya Moodley"];
const EXTRA_DRIVER_NAMES = ["Mandla Shabalala", "Sbu Ngcobo", "Kevin Naicker", "Themba Mkhize", "Willem Coetzee", "Nhlanhla Cele", "Andile Gumede", "Riaan du Plessis", "Siyabonga Ntuli", "Musa Hlongwane", "Deon Fourie", "Vusi Mabaso", "Thulani Zondi", "Sandile Majola", "Gareth Pillay", "Lindani Mthethwa", "Kabelo Mokoena", "Neo Masilela", "Jabu Radebe", "Hendrik Venter", "Sizwe Buthelezi", "Mpho Tau", "Ashwin Govender", "Bheki Mnguni", "Tumi Letsoalo", "Dumisani Khanyile", "Shaun Moodley"];
const STAFF = [
  ["admin", "Company Administrator", "Naledi Zungu"],
  ["dispatch1", "Dispatch and Logistics Officer", "Themba Nxumalo"],
  ["dispatch2", "Dispatch and Logistics Officer", "Karen Smit"],
  ["gate.dbn", "Gate Security Officer", "Sibusiso Mthembu"],
  ["gate.dbnheavy", "Gate Security Officer", "Lwazi Hadebe"],
  ["gate.jhb", "Gate Security Officer", "Tebogo Molefe"],
  ["gate.pmb", "Gate Security Officer", "Phumlani Dube"],
  ["supervisor1", "Security Supervisor / Approving Manager", "Lindiwe Ngubane"],
  ["supervisor2", "Security Supervisor / Approving Manager", "Marius Brink"],
  ["fleet", "Fleet and GPS Manager", "Reshma Singh"],
  ["accounts", "Accountant / Finance and Compliance Officer", "Grace Mabena"],
  ["auditor", "Internal Investigator / Auditor", "Nicole Daniels"],
  ["executive", "Executive Read-Only Viewer", "David Chetty"],
] as const;

/* ---------------- fleet ---------------- */
type TypeKey = "articulated" | "box" | "tanker" | "bakkie" | "doublecab" | "van" | "minibus" | "sedan" | "suv";
type SiteKey = "dbn" | "jhb" | "pmb";
const BODY: Record<TypeKey, string> = { articulated: "ARTICULATED_TRUCK", box: "BOX_TRUCK", tanker: "TANKER", bakkie: "SINGLE_CAB_BAKKIE", doublecab: "DOUBLE_CAB_BAKKIE", van: "PANEL_VAN", minibus: "MINIBUS", sedan: "SEDAN", suv: "SUV" };
const CATEGORY: Record<TypeKey, string> = { articulated: "TRUCK", box: "TRUCK", tanker: "TRUCK", bakkie: "BAKKIE_PICKUP", doublecab: "BAKKIE_PICKUP", van: "VAN", minibus: "PASSENGER", sedan: "SALES_REPRESENTATIVE", suv: "PASSENGER" };
const MODELS: Record<TypeKey, Array<[string, string, string]>> = {
  articulated: [["Volvo", "FH 440 6x4", "Orange"], ["Scania", "R 500", "Blue"], ["Mercedes-Benz", "Actros 2645", "Red"], ["MAN", "TGS 26.440", "Green"], ["UD Trucks", "Quon GW 26.460", "Orange"], ["Volvo", "FH 520", "Blue"], ["Scania", "G 460", "Red"], ["Mercedes-Benz", "Actros 2652", "Orange"]],
  box: [["Isuzu", "FTR 850 AMT", "White"], ["Hino", "500 1627", "Yellow"], ["Isuzu", "NPR 400", "White"], ["UD Trucks", "Croner PKE 250", "Blue"], ["Hino", "300 815", "White"]],
  tanker: [["UD Trucks", "Quester CWE 370 tanker", "Silver"], ["Mercedes-Benz", "Axor 2628 tanker", "Silver"], ["MAN", "TGS 26.360 tanker", "Silver"]],
  bakkie: [["Toyota", "Hilux 2.4 GD-6 S/C", "White"], ["Isuzu", "D-Max 1.9 S/C", "Silver"], ["Nissan", "Navara 2.5 S/C", "White"], ["Ford", "Ranger 2.2 XL S/C", "White"], ["Toyota", "Hilux 2.0 VVTi S/C", "Silver"]],
  doublecab: [["Ford", "Ranger 2.0 XLT D/C", "Grey"], ["Toyota", "Hilux 2.8 Raider D/C", "White"], ["Isuzu", "D-Max 3.0 LSE D/C", "Orange"], ["Volkswagen", "Amarok 2.0 BiTDI D/C", "Grey"], ["Nissan", "Navara 2.5 SE D/C", "White"]],
  van: [["Volkswagen", "Crafter 50 2.0 TDI", "White"], ["Hyundai", "H100 2.6D", "Silver"], ["Mercedes-Benz", "Sprinter 516 CDI", "White"], ["Toyota", "Quantum 2.8 panel van", "Silver"]],
  minibus: [["Toyota", "Quantum 2.8 GL 14-seater", "White"], ["Toyota", "Quantum 2.8 SLWB 14-seater", "White"], ["Mercedes-Benz", "Sprinter 516 22-seater", "White"]],
  sedan: [["Volkswagen", "Polo Sedan 1.6 Life", "Silver"], ["Toyota", "Corolla 1.8 XS", "Silver"], ["Honda", "Ballade 1.5 Elegance", "Black"], ["Hyundai", "Accent 1.6 Fluid", "Silver"], ["Toyota", "Corolla Quest 1.8", "Black"], ["Mazda", "Mazda3 1.5 Dynamic sedan", "Silver"]],
  suv: [["Toyota", "Fortuner 2.4 GD-6", "White"], ["Toyota", "Corolla Cross 1.8 XS", "White"], ["Hyundai", "Creta 1.5", "Black"], ["Ford", "Everest 2.0 XLT", "White"], ["Volkswagen", "Tiguan 1.4 TSI", "Black"], ["Haval", "Jolion 1.5T", "White"]],
};
const HOME: Record<TypeKey, SiteKey[]> = {
  articulated: ["dbn", "dbn", "dbn", "dbn", "dbn", "jhb", "jhb", "jhb"],
  box: ["dbn", "dbn", "dbn", "jhb", "jhb"],
  tanker: ["dbn", "dbn", "dbn"],
  bakkie: ["dbn", "pmb", "pmb", "jhb", "dbn"],
  doublecab: ["pmb", "dbn", "pmb", "jhb", "dbn"],
  van: ["dbn", "dbn", "jhb", "jhb"],
  minibus: ["dbn", "dbn", "jhb"],
  sedan: ["dbn", "dbn", "dbn", "jhb", "dbn", "jhb"],
  suv: ["dbn", "dbn", "jhb", "pmb", "jhb", "dbn"],
};
const CAPACITY: Record<TypeKey, number | null> = { articulated: 34, box: 8.5, tanker: 18, bakkie: 1.1, doublecab: 1.0, van: 1.8, minibus: null, sedan: null, suv: null };
const LITRES_PER_100: Record<TypeKey, number> = { articulated: 38, box: 22, tanker: 35, bakkie: 9.5, doublecab: 10, van: 11, minibus: 12, sedan: 7, suv: 9 };
const TANK_L: Record<TypeKey, number> = { articulated: 600, box: 200, tanker: 400, bakkie: 80, doublecab: 80, van: 80, minibus: 70, sedan: 50, suv: 70 };
const SERVICE_KM: Record<TypeKey, number> = { articulated: 30_000, box: 20_000, tanker: 25_000, bakkie: 15_000, doublecab: 15_000, van: 15_000, minibus: 15_000, sedan: 15_000, suv: 15_000 };
const SITE_PLACE: Record<SiteKey, PlaceKey> = { dbn: "durbanDepot", jhb: "jhbDepot", pmb: "pmbYard" };
const WORKSHOP: Record<SiteKey, { name: string; at: LatLng }> = {
  dbn: { name: "Fictional Truck & Auto Workshop, Prospecton", at: PLACES.prospecton.at },
  jhb: { name: "Fictional Fleet Workshop, Germiston", at: [-26.215, 28.168] },
  pmb: { name: "Fictional Service Centre, Willowton", at: [-29.574, 30.401] },
};

interface VehicleSpec {
  idx: number; id: string; fleet: string; reg: string; type: TypeKey; make: string; model: string; colour: string; year: number;
  home: SiteKey; capacity: number | null; pool: boolean;
}

function regFor(site: SiteKey, n: number, rnd: () => number): string {
  const letters = "BCDFGHJKLMNPRSTVWXYZ";
  const L = () => letters[Math.floor(rnd() * letters.length)];
  const d3 = () => String(100 + Math.floor(rnd() * 900));
  if (site === "jhb") return `${L()}${L()} ${String(10 + (n % 89)).padStart(2, "0")} ${L()}${L()} GP`;
  return `${site === "pmb" ? "NP" : "ND"} ${d3()}-${d3()}`;
}

function buildFleet(rnd: () => number): VehicleSpec[] {
  const order: Array<[TypeKey, number]> = [["articulated", 8], ["box", 5], ["tanker", 3], ["bakkie", 5], ["doublecab", 5], ["van", 4], ["minibus", 3], ["sedan", 6], ["suv", 6]];
  const out: VehicleSpec[] = [];
  for (const [type, count] of order) {
    for (let i = 0; i < count; i++) {
      const idx = out.length + 1;
      const [make, model, colour] = MODELS[type][i % MODELS[type].length];
      const home = HOME[type][i];
      out.push({
        idx, id: gid("vehicle", String(idx).padStart(3, "0")), fleet: `GLF-${String(idx).padStart(3, "0")}`, reg: regFor(home, idx, rnd), type, make, model, colour,
        year: 2019 + Math.floor(rnd() * 6), home, capacity: CAPACITY[type],
        // Pool vehicles have no permanent driver; relief drivers take them out.
        pool: (type === "minibus" && i === 2) || (type === "suv" && (i === 4 || i === 5)),
      });
    }
  }
  return out;
}

/* ---------------- trip plans ---------------- */
interface Plan {
  type: "DELIVERY" | "COLLECTION" | "SITE_TRANSFER" | "MAINTENANCE" | "SALES_VISIT" | "SERVICE" | "OTHER";
  km: number; path: LatLng[]; label: string; destination: string; to: SiteKey; durationMs: number; cargo: string | null; illustrative: string;
  stops?: number;
}

const CUSTOMERS = ["Fictional Foods DC", "Fictional Hardware Wholesale", "Fictional Pharma Distribution", "Fictional Beverage Depot", "Fictional Retail Group DC", "Fictional Packaging Co.", "Fictional Agri Co-op", "Fictional Building Supplies"];
const CARGO = ["pallets of packaged foods", "pallets of beverages", "palletised hardware", "bagged maize", "building materials", "retail stock (mixed)", "packaging materials", "pharmaceuticals (ambient)"];
const SALES_STOPS: PlaceKey[] = ["westville", "pinetown", "umhlanga", "durban", "ballito", "amanzimtoti", "kingShaka"];

function roundTripPath(out: LatLng[]): LatLng[] {
  return [...out, ...[...out].reverse().slice(1)];
}

function planFor(v: VehicleSpec, at: SiteKey, rnd: () => number): Plan {
  const r = rnd();
  const cust = CUSTOMERS[Math.floor(rnd() * CUSTOMERS.length)];
  const cargoText = (tonnes: number) => `${Math.round(tonnes * 10) / 10} t ${CARGO[Math.floor(rnd() * CARGO.length)]} · manifest MF-${Math.floor(10000 + rnd() * 89999)} (simulated)`;
  const roundTrip = (key: keyof typeof CORRIDORS, speed: number, dwellH: number, type: Plan["type"], cargo: string | null, dest: string): Plan => {
    const c = CORRIDORS[key];
    return { type, km: c.km * 2, path: roundTripPath(corridorPath(c)), label: c.label, destination: dest, to: at, durationMs: ((c.km * 2) / speed + dwellH) * H, cargo, illustrative: c.label };
  };
  const cap = v.capacity ?? 1;
  switch (v.type) {
    case "articulated": {
      if (at === "dbn" && r < 0.6) return { type: "SITE_TRANSFER", km: 570, path: corridorPath(CORRIDORS.dbnJhb), label: CORRIDORS.dbnJhb.label, destination: "Johannesburg: City Deep DC", to: "jhb", durationMs: (570 / 62 + 1.5) * H, cargo: cargoText(cap * (0.7 + rnd() * 0.28)), illustrative: CORRIDORS.dbnJhb.label };
      if (at === "jhb" && r < 0.7) return { type: "SITE_TRANSFER", km: 570, path: corridorPath(CORRIDORS.dbnJhb, true), label: "Johannesburg → Durban (N3, illustrative)", destination: "Durban: Bayhead Depot", to: "dbn", durationMs: (570 / 62 + 1.5) * H, cargo: cargoText(cap * (0.55 + rnd() * 0.4)), illustrative: "Johannesburg → Durban (N3, illustrative)" };
      if (at === "dbn") return r < 0.85 ? roundTrip("dbnRb", 60, 3, "DELIVERY", cargoText(cap * 0.8), `${cust}, Richards Bay`) : roundTrip("dbnNewcastle", 60, 3, "DELIVERY", cargoText(cap * 0.75), `${cust}, Newcastle`);
      if (r < 0.9) return roundTrip("jhbPta", 45, 2.5, "DELIVERY", cargoText(cap * 0.7), `${cust}, Pretoria`);
      return roundTrip("jhbNewcastle", 60, 3, "COLLECTION", cargoText(cap * 0.6), `${cust}, Newcastle`);
    }
    case "box":
    case "van": {
      if (at === "jhb") return roundTrip(r < 0.7 ? "jhbPta" : "jhbPta", 40, 2 + rnd() * 3, "DELIVERY", cargoText(cap * (0.4 + rnd() * 0.55)), `${cust}, ${r < 0.5 ? "Midrand" : "Pretoria"}`);
      const key = r < 0.35 ? "dbnPmb" : r < 0.6 ? "dbnBallito" : r < 0.8 ? "dbnSouth" : v.type === "box" ? "dbnRb" : "dbnBallito";
      return roundTrip(key, key === "dbnRb" ? 55 : 40, 2 + rnd() * 3, "DELIVERY", cargoText(cap * (0.4 + rnd() * 0.55)), `${cust}, ${PLACES[CORRIDORS[key].via[CORRIDORS[key].via.length - 1]].name}`);
    }
    case "tanker":
      return r < 0.45 ? roundTrip("dbnRb", 55, 2.5, "DELIVERY", `Diesel 50 ppm ${Math.round(14 + rnd() * 4)} 000 L (UN1202) (simulated)`, "Fictional Fuel Depot, Richards Bay") : r < 0.75 ? roundTrip("dbnNewcastle", 55, 2.5, "DELIVERY", `Diesel 50 ppm ${Math.round(14 + rnd() * 4)} 000 L (UN1202) (simulated)`, "Fictional Fuel Depot, Newcastle") : roundTrip("dbnSouth", 35, 2, "DELIVERY", `Petrol ULP 95 ${Math.round(10 + rnd() * 6)} 000 L (UN1203) (simulated)`, "Fictional Fuel Station, Amanzimtoti");
    case "bakkie":
    case "doublecab": {
      const key = at === "pmb" ? (r < 0.6 ? "pmbLocal" : "dbnPmb") : at === "jhb" ? "jhbPta" : r < 0.5 ? "dbnSouth" : r < 0.8 ? "dbnBallito" : "dbnPmb";
      const c = CORRIDORS[key];
      const path = key === "dbnPmb" && at === "pmb" ? roundTripPath(corridorPath(c, true)) : roundTripPath(corridorPath(c));
      return { type: "SERVICE", km: c.km * 2, path, label: c.label, destination: `Fictional client site, ${PLACES[(key === "dbnPmb" && at === "pmb" ? c.via[0] : c.via[c.via.length - 1])].name}`, to: at, durationMs: ((c.km * 2) / 50 + 3 + rnd() * 3) * H, cargo: null, illustrative: c.label };
    }
    case "minibus": {
      if (at === "jhb") return roundTrip("jhbPta", 45, 1, "OTHER", null, "Staff shuttle, Pretoria office (simulated)");
      return roundTrip("dbnAirport", 45, 0.5, "OTHER", null, "Staff shuttle, King Shaka Airport (simulated)");
    }
    case "sedan": {
      if (at === "jhb") return roundTrip("jhbPta", 45, 4 + rnd() * 2, "SALES_VISIT", null, "Client visits: Midrand, Pretoria (simulated)");
      const n = 3 + Math.floor(rnd() * 3);
      const stops = [...SALES_STOPS].sort(() => rnd() - 0.5).slice(0, n);
      const pts: LatLng[] = [PLACES.durbanDepot.at, ...stops.map((s) => PLACES[s].at), PLACES.durbanDepot.at];
      const km = Math.round(pts.slice(1).reduce((a, p, i) => a + haversineKm(pts[i], p), 0) * 1.3);
      return { type: "SALES_VISIT", km, path: pts, label: "Client visits, Durban metro (illustrative)", destination: `Client visits: ${stops.map((s) => PLACES[s].name).join(", ")} (simulated)`, to: at, durationMs: (km / 35 + n * 0.9) * H, cargo: null, illustrative: "Client visits, Durban metro (illustrative)", stops: n };
    }
    case "suv":
    default:
      if (at === "pmb") return roundTrip("dbnPmb", 75, 3, "OTHER", null, "Management visit, Durban office (simulated)");
      if (at === "jhb") return roundTrip("jhbPta", 50, 3, "OTHER", null, "Management visit, Pretoria client (simulated)");
      return r < 0.5 ? roundTrip("dbnPmb", 75, 3, "OTHER", null, "Site inspection, Pietermaritzburg yard (simulated)") : roundTrip("dbnBallito", 50, 3, "OTHER", null, "Client meeting, Ballito (simulated)");
  }
}

function maintenancePlan(at: SiteKey, rnd: () => number, reason: string): Plan {
  const w = WORKSHOP[at];
  const from = PLACES[SITE_PLACE[at]].at;
  const km = Math.max(8, Math.round(haversineKm(from, w.at) * 1.3));
  return { type: "MAINTENANCE", km: km * 2, path: [from, w.at, from], label: "Depot → workshop (illustrative)", destination: `${w.name}: ${reason} (simulated)`, to: at, durationMs: (1 + Math.floor(rnd() * 3)) * DAY - 4 * H, cargo: null, illustrative: "Depot → workshop (illustrative)" };
}

/* ---------------- record builders ---------------- */
type Row = Record<string, unknown>;

interface Ctx {
  rnd: () => number;
  staff: Record<string, string>; // local -> userId
  gateBySite: Record<SiteKey, { id: string; officer: string }>;
  heavyGateDbn: { id: string; officer: string };
  siteIds: Record<SiteKey, string>;
  items: Array<{ id: string; key: string; reading?: "km" | "%"; severity: string | null }>;
  rows: { movements: Row[]; gates: Row[]; results: Row[]; exceptions: Row[]; recons: Row[]; discrepancies: Row[]; telematics: Row[]; audits: Row[]; docs: Row[] };
  seq: number;
  telematicsFrom: number;
}

function audit(ctx: Ctx, at: Date, userId: string | null, action: string, entityType: string, entityId: string, extra: { relatedGateEventId?: string; afterValue?: unknown } = {}) {
  ctx.rows.audits.push({ id: gid("audit", ctx.rows.audits.length + 1), tenantId: GB_DEMO.tenantId, userId, timestamp: at, action, entityType, entityId, reason: SIM, afterValue: extra.afterValue ?? undefined, relatedGateEventId: extra.relatedGateEventId ?? null });
}

interface TripInput {
  v: VehicleSpec; driverId: string; from: SiteKey; plan: Plan; depart: number; arrive: number | null; // null = still out
  state: "COMPLETED" | "IN_PROGRESS" | "APPROVED" | "SUBMITTED" | "DENIED" | "AT_GATE_OUT" | "HELD_AT_RETURN";
  odoStart: number; fuelStart: number; returnFail?: "body" | "tyres"; failResolvedAt?: number; departFail?: "tyres" | "lights";
  scenario?: string; now: number;
}

/** Writes one trip's movement, gate events, checklist, exceptions, reconciliation, telematics and audit rows. Returns the end odometer. */
function writeTrip(ctx: Ctx, t: TripInput): { odoEnd: number; fuelEnd: number } {
  const { v, plan } = t;
  ctx.seq += 1;
  const n = ctx.seq;
  const movementId = gid("movement", n);
  const ref = `GLF-${new Date(t.depart).toISOString().slice(2, 7).replace("-", "")}-${String(n).padStart(5, "0")}`;
  const dispatcher = v.home === "jhb" ? ctx.staff["dispatch2"] : ctx.staff["dispatch1"];
  const approver = n % 3 === 0 ? ctx.staff["supervisor2"] : ctx.staff["supervisor1"];
  const created = t.depart - (2 + Math.floor(ctx.rnd() * 20)) * H;
  const submitted = created + 10 * MIN;
  const approved = submitted + (20 + Math.floor(ctx.rnd() * 120)) * MIN;
  const expectedReturn = t.plan.to === t.from ? t.depart + plan.durationMs : t.depart + plan.durationMs;
  const actualKm = Math.max(1, Math.round(plan.km * (0.97 + ctx.rnd() * 0.06)));
  const litres = (actualKm * LITRES_PER_100[v.type]) / 100;
  const fuelDrop = Math.min(t.fuelStart - 8, (litres / TANK_L[v.type]) * 100);
  const odoEnd = t.odoStart + actualKm;
  const fuelEnd = Math.round((t.fuelStart - fuelDrop) * 10) / 10;
  const status =
    t.state === "COMPLETED" ? "COMPLETED"
      : t.state === "DENIED" ? "CANCELLED"
        : t.state === "SUBMITTED" ? "SUBMITTED"
          : t.state === "APPROVED" || t.state === "AT_GATE_OUT" ? "APPROVED"
            : "IN_PROGRESS";
  const purpose = `${t.scenario ? `${t.scenario}: ` : ""}${plan.type === "SALES_VISIT" ? "Sales client visits" : plan.type === "SERVICE" ? "Field service call-out" : plan.type === "MAINTENANCE" ? "Scheduled maintenance" : plan.cargo ? "Customer delivery" : "Company travel"} (simulated)`;
  const done = t.arrive != null ? t.arrive : null;
  ctx.rows.movements.push({
    id: movementId, tenantId: GB_DEMO.tenantId, siteId: ctx.siteIds[t.from], vehicleId: v.id, driverId: t.driverId, movementType: plan.type, purpose,
    destination: plan.destination, expectedDepartureAt: new Date(t.depart), expectedReturnAt: new Date(expectedReturn), expectedDistanceKm: plan.km,
    customerProjectJobReference: plan.type === "SERVICE" ? `JOB-${10000 + n}` : null,
    deliveryOrCollectionReference: plan.cargo ? `DN-${200000 + n}` : null, purchaseOrderReference: plan.cargo ? `PO-${50000 + n}` : null,
    approvedCargoSummary: plan.cargo, sealOrContainerReference: plan.cargo && v.capacity && v.capacity > 2 ? `SL-${900000 + n}` : null,
    senderName: plan.cargo ? "GenBridge L&FS dispatch (simulated)" : null, recipientName: plan.cargo ? plan.destination.split(",")[0] : null,
    referenceCode: ref, requesterUserId: dispatcher, approverUserId: status === "SUBMITTED" ? null : approver, status,
    approvalComments: status === "SUBMITTED" ? null : "Approved (simulated)", cancelledAt: t.state === "DENIED" ? new Date(t.depart + 30 * MIN) : null,
    cancelledReason: t.state === "DENIED" ? "Failed pre-trip gate inspection; vehicle sent for repair (simulated)" : null,
    createdAt: new Date(created), updatedAt: new Date(done ?? (t.state === "DENIED" ? t.depart + 30 * MIN : status === "SUBMITTED" ? submitted : status === "APPROVED" ? approved : t.depart + 15 * MIN)),
  });
  audit(ctx, new Date(created), dispatcher, "movement.created", "MovementAuthorisation", movementId, { afterValue: { referenceCode: ref } });
  audit(ctx, new Date(submitted), dispatcher, "movement.submitted", "MovementAuthorisation", movementId);
  if (status !== "SUBMITTED") audit(ctx, new Date(approved), approver, "movement.approved", "MovementAuthorisation", movementId);
  if (status === "SUBMITTED" || t.state === "APPROVED") return { odoEnd: t.odoStart, fuelEnd: t.fuelStart };

  const outGate = v.type === "articulated" || v.type === "tanker" ? (t.from === "dbn" ? ctx.heavyGateDbn : ctx.gateBySite[t.from]) : ctx.gateBySite[t.from];
  const inGate = ctx.gateBySite[plan.to];
  const legs: Array<{ dir: "EXIT" | "ENTRY"; start: number; gate: { id: string; officer: string }; odo: number; fuel: number; fail?: string; open?: boolean; held?: boolean }> = [];
  legs.push({ dir: "EXIT", start: t.depart - 15 * MIN, gate: outGate, odo: t.odoStart, fuel: t.fuelStart, fail: t.departFail, open: t.state === "AT_GATE_OUT" });
  if (done != null || t.state === "HELD_AT_RETURN") legs.push({ dir: "ENTRY", start: (done ?? t.now) - 15 * MIN, gate: inGate, odo: odoEnd, fuel: fuelEnd, fail: t.returnFail, held: t.state === "HELD_AT_RETURN" });

  const gateIds: string[] = [];
  for (const leg of legs) {
    const geId = gid("gate-event", `${n}-${leg.dir === "EXIT" ? "out" : "in"}`);
    gateIds.push(geId);
    const denied = leg.dir === "EXIT" && !!leg.fail;
    const hasException = !!leg.fail;
    const verified = leg.start + 3 * MIN;
    const checks = leg.start + 5 * MIN;
    const resolvedAt = leg.dir === "ENTRY" && hasException && !leg.held ? (t.failResolvedAt ?? leg.start + 6 * H) : null;
    const cleared = leg.open || leg.held ? null : denied ? leg.start + 14 * MIN : resolvedAt ? resolvedAt + 10 * MIN : leg.start + 12 * MIN;
    const completedAt = cleared == null ? null : cleared + 2 * MIN;
    const supervisor = n % 2 === 0 ? ctx.staff["supervisor1"] : ctx.staff["supervisor2"];
    ctx.rows.gates.push({
      id: geId, tenantId: GB_DEMO.tenantId, siteId: ctx.siteIds[leg.dir === "EXIT" ? t.from : plan.to], gateId: leg.gate.id, direction: leg.dir, vehicleId: v.id, driverId: t.driverId,
      movementAuthorisationId: movementId, securityOfficerUserId: leg.gate.officer, status: leg.open ? "VEHICLE_CHECKS_IN_PROGRESS" : leg.held ? "SUPERVISOR_REVIEW" : denied ? "DENIED" : "COMPLETED",
      identityVerificationResult: "MANUAL_VERIFIED_SIMULATED", identityVerifiedAt: new Date(verified), startedAt: new Date(leg.start), completedAt: completedAt ? new Date(completedAt) : null,
      decision: cleared == null ? null : denied ? "DENIED" : "CLEARED", decisionReason: cleared == null ? null : denied ? `Pre-trip ${leg.fail} defect: not roadworthy (simulated)` : hasException ? "Cleared after supervisor review (simulated)" : "All checks passed (simulated)",
      decisionByUserId: cleared == null ? null : denied || hasException ? supervisor : leg.gate.officer, decisionAt: cleared ? new Date(cleared) : null,
      createdAt: new Date(leg.start), updatedAt: new Date(completedAt ?? (leg.held ? leg.start + 20 * MIN : checks)),
    });
    const officer = leg.gate.officer;
    audit(ctx, new Date(leg.start), officer, "gateEvent.started", "GateEvent", geId, { relatedGateEventId: geId, afterValue: { direction: leg.dir } });
    audit(ctx, new Date(verified), officer, "gateEvent.identityVerifiedManually", "GateEvent", geId, { relatedGateEventId: geId });
    audit(ctx, new Date(checks), officer, "gateEvent.vehicleChecksStarted", "GateEvent", geId, { relatedGateEventId: geId });

    for (let i = 0; i < ctx.items.length; i++) {
      const item = ctx.items[i];
      const recorded = checks + (i + 1) * MIN;
      const failed = leg.fail === item.key;
      const notApplicable = item.key === "seal" && !(plan.cargo && v.capacity && v.capacity > 2);
      const resultId = gid("result", `${n}-${leg.dir === "EXIT" ? "o" : "i"}-${item.key}`);
      if (leg.open && i > 2) break; // checks still in progress
      ctx.rows.results.push({
        id: resultId, tenantId: GB_DEMO.tenantId, gateEventId: geId, inspectionItemId: item.id,
        outcome: failed ? "FAIL" : notApplicable ? "NOT_APPLICABLE" : "PASS",
        readingValue: item.reading === "km" ? String(leg.odo) : item.reading === "%" ? String(Math.round(leg.fuel)) : null, readingUnit: item.reading ?? null,
        comment: failed ? (item.key === "body" ? "New scrape and dent, left rear panel (simulated)" : item.key === "tyres" ? "Sidewall bulge, rear left tyre (simulated)" : "Brake light not working (simulated)") : null,
        exceptionSeverity: failed ? "HIGH" : null, supervisorApprovalRequired: failed, recordedByUserId: officer, recordedAt: new Date(recorded),
      });
      if (failed) {
        const exId = gid("exception", `${n}-${leg.dir}`);
        ctx.rows.exceptions.push({
          id: exId, tenantId: GB_DEMO.tenantId, gateEventId: geId, vehicleId: v.id, inspectionResultId: resultId, description: `${item.key === "body" ? "New body damage found" : item.key === "tyres" ? "Tyre defect found" : "Lighting defect found"} at ${leg.dir === "EXIT" ? "departure" : "return"} inspection (simulated)`,
          severity: "HIGH", requiresSupervisorApproval: true, outcomeAction: denied ? "WORKSHOP_LOCKOUT" : "MANUAL_REVIEW", raisedByUserId: officer, raisedAt: new Date(recorded),
          resolvedByUserId: resolvedAt || denied ? supervisor : null, resolvedAt: resolvedAt ? new Date(resolvedAt) : denied ? new Date(leg.start + 13 * MIN) : null,
          resolutionNotes: resolvedAt ? "Driver statement taken; damage logged for repair (simulated)" : denied ? "Vehicle withdrawn from trip and booked for repair (simulated)" : null,
          violationType: item.key === "body" ? "NEW_DAMAGE_ON_RETURN" : item.key === "tyres" ? "TYRE_DEFECT" : "LIGHTING_DEFECT",
        });
        audit(ctx, new Date(recorded), officer, "gateEvent.exceptionRaised", "GateEvent", geId, { relatedGateEventId: geId });
        if (resolvedAt || denied) audit(ctx, new Date(resolvedAt ?? leg.start + 13 * MIN), supervisor, "gateEvent.exceptionResolved", "GateEvent", geId, { relatedGateEventId: geId });
      }
    }
    if (cleared) {
      audit(ctx, new Date(cleared), denied || hasException ? supervisor : officer, denied ? "gateEvent.denied" : "gateEvent.cleared", "GateEvent", geId, { relatedGateEventId: geId });
      if (!denied) {
        if (leg.dir === "EXIT") audit(ctx, new Date(cleared), officer, "movement.started", "MovementAuthorisation", movementId);
        audit(ctx, new Date(completedAt!), officer, "gateEvent.completed", "GateEvent", geId, { relatedGateEventId: geId });
      }
    }
  }
  if (t.state === "DENIED") {
    audit(ctx, new Date(t.depart + 30 * MIN), dispatcher, "movement.cancelled", "MovementAuthorisation", movementId);
    return { odoEnd: t.odoStart, fuelEnd: t.fuelStart };
  }
  if (status === "COMPLETED") {
    audit(ctx, new Date(done! + 14 * MIN), legs[1].gate.officer, "movement.completed", "MovementAuthorisation", movementId);
    const reconId = gid("recon", n);
    const conditionIssue = !!t.returnFail;
    ctx.rows.recons.push({
      id: reconId, tenantId: GB_DEMO.tenantId, movementAuthorisationId: movementId, departureGateEventId: gateIds[0], returnGateEventId: gateIds[1],
      departureOdometer: t.odoStart, returnOdometer: odoEnd, kmTravelled: actualKm, departureFuelPercent: Math.round(t.fuelStart), returnFuelPercent: Math.round(fuelEnd),
      fuelDeltaPercent: Math.round(fuelEnd) - Math.round(t.fuelStart), status: conditionIssue ? "RESOLVED" : "NO_DISCREPANCIES", builtByUserId: null,
      trackerReconciliationStatus: "PENDING", createdAt: new Date(done! + 15 * MIN), updatedAt: new Date(conditionIssue ? t.failResolvedAt ?? done! + 6 * H : done! + 15 * MIN),
    });
    audit(ctx, new Date(done! + 15 * MIN), null, "reconciliation.built", "Reconciliation", reconId);
    if (conditionIssue) {
      ctx.rows.discrepancies.push({
        id: gid("discrepancy", n), tenantId: GB_DEMO.tenantId, reconciliationId: reconId, category: t.returnFail === "tyres" ? "TYRE_CONDITION" : "VEHICLE_CONDITION", severity: "HIGH",
        description: "Condition changed between departure and return inspections (simulated)", departureValue: "PASS", returnValue: "FAIL",
        inspectionItemId: ctx.items.find((i) => i.key === t.returnFail)!.id, linkedExceptionId: gid("exception", `${n}-ENTRY`), status: "RESOLVED",
        resolvedByUserId: n % 2 === 0 ? ctx.staff["supervisor1"] : ctx.staff["supervisor2"], resolvedAt: new Date(t.failResolvedAt ?? done! + 6 * H),
        resolutionNotes: "Repair booked; driver statement on file (simulated)", createdAt: new Date(done! + 15 * MIN), updatedAt: new Date(t.failResolvedAt ?? done! + 6 * H),
      });
    }
  }

  // Simulated positions along the illustrative path (recent trips only).
  const tEnd = done ?? t.now;
  if ((status === "COMPLETED" || status === "IN_PROGRESS") && tEnd >= ctx.telematicsFrom) {
    const span = Math.max(1, (done ?? t.depart + plan.durationMs) - t.depart);
    const step = span > 6 * H ? 15 * MIN : span > 2 * H ? 8 * MIN : 4 * MIN;
    let prev: LatLng | null = null;
    for (let ts = t.depart; ts <= tEnd; ts += step) {
      const f = Math.min(done != null ? 1 : 0.94, (ts - t.depart) / span);
      const p = pointAlong(plan.path, f);
      const kmSoFar = actualKm * f;
      const moving = f > 0 && f < 1;
      ctx.rows.telematics.push({
        id: gid("tele", `${n}-${ts}`), tenantId: GB_DEMO.tenantId, vehicleId: v.id, source: "SYNTHETIC", latitude: p[0], longitude: p[1],
        speedKmh: moving ? Math.round((plan.km / (plan.durationMs / H)) * (0.8 + ctx.rnd() * 0.4)) : 0, headingDegrees: prev ? Math.round(headingDeg(prev, p)) : null,
        ignitionOn: moving, odometerKm: Math.round(t.odoStart + kmSoFar), driverReference: t.driverId, recordedAt: new Date(ts), receivedAt: new Date(ts), normalizedAt: new Date(ts),
        providerReference: movementId, providerId: "demo-simulator", freshness: t.now - ts < 20 * MIN ? "FRESH" : "STALE", mappingState: "MAPPED",
        confidenceLimitations: `Simulated position on an illustrative path (${plan.illustrative}); not a GPS fix.`, isSynthetic: true,
      });
      prev = p;
    }
  }
  return { odoEnd: status === "COMPLETED" || status === "IN_PROGRESS" ? (done != null ? odoEnd : t.odoStart) : t.odoStart, fuelEnd: done != null ? fuelEnd : t.fuelStart };
}

/* ---------------- main ---------------- */
export async function resetGenBridgeDemo(prisma: PrismaClient): Promise<boolean> {
  const existing = await prisma.tenant.findUnique({ where: { slug: GB_DEMO.slug }, select: { id: true, slug: true, name: true } });
  if (!existing) return false;
  if (existing.id !== GB_DEMO.tenantId || existing.name !== GB_DEMO.name) throw new Error("Refusing reset: tenant does not match the fixed demo identity.");
  const media = await prisma.mediaAsset.findMany({ where: { tenantId: existing.id }, select: { storageKey: true } });
  await prisma.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = replica");
      await tx.auditLog.deleteMany({ where: { tenantId: GB_DEMO.tenantId } });
      await tx.$executeRawUnsafe("SET LOCAL session_replication_role = origin");
      await tx.tenant.delete({ where: { id: GB_DEMO.tenantId } });
    },
    { timeout: 600_000 },
  );
  const root = path.resolve(process.cwd(), STORAGE_LOCAL_PATH);
  for (const { storageKey } of media) {
    if (!storageKey.startsWith(`${GB_DEMO.tenantId}/`)) continue;
    const target = path.resolve(root, storageKey);
    if (!target.startsWith(`${root}${path.sep}`)) continue;
    await fs.unlink(target).catch(() => undefined);
    await fs.unlink(`${target}.meta.json`).catch(() => undefined);
  }
  return true;
}

async function insertChunks(prisma: PrismaClient, model: string, rows: Row[], size = 2000) {
  const delegate = (prisma as unknown as Record<string, { createMany: (args: { data: Row[] }) => Promise<unknown> }>)[model];
  for (let i = 0; i < rows.length; i += size) await delegate.createMany({ data: rows.slice(i, i + size) });
}

export interface SeedSummary { vehicles: number; drivers: number; users: number; trips: number; gateEvents: number; inspections: number; exceptions: number; telematics: number; audits: number; from: string; to: string }

export async function seedGenBridgeDemo(prisma: PrismaClient, now = new Date(), log: (m: string) => void = () => undefined): Promise<SeedSummary> {
  const adminPassword = process.env.FLEET_DEMO_ADMIN_PASSWORD;
  const staffPassword = process.env.DEMO_SEED_PASSWORD;
  if (!adminPassword || adminPassword.length < 14) throw new Error("Set FLEET_DEMO_ADMIN_PASSWORD (14+ characters) in .env for the demo administrator.");
  if (!staffPassword || staffPassword.length < 12) throw new Error("Set DEMO_SEED_PASSWORD (12+ characters) in .env for the other demo users.");

  const rnd = mulberry32(20261103);
  const NOW = now.getTime();
  const START = NOW - 365 * DAY;
  log("Removing the previous demo tenant (only this tenant)…");
  await resetGenBridgeDemo(prisma);

  const template = await prisma.tenant.findUnique({ where: { slug: "acme-logistics" }, select: { id: true } });
  if (!template) throw new Error("Run `npm run seed` first; the local role-template tenant is missing.");
  const roleNames = [...new Set([...STAFF.map((s) => s[1] as string), "Driver (Mobile)"])];
  const templateRoles = await prisma.role.findMany({ where: { tenantId: template.id, name: { in: roleNames } }, include: { rolePermissions: { select: { permissionId: true } } } });
  if (templateRoles.length !== roleNames.length) throw new Error("Local role template incomplete; refusing to invent permissions.");

  await prisma.tenant.create({
    data: {
      id: GB_DEMO.tenantId, slug: GB_DEMO.slug, name: GB_DEMO.name, timezone: "Africa/Johannesburg", industry: "Logistics and field services (SIMULATED demonstration)",
      contactEmail: gbEmail("workspace"), contactPhone: "+27 00 000 0000", address: "Fictional address for demonstration only",
      departments: ["Long haul", "Regional distribution", "Field services", "Sales", "Management"], demoWorkspace: true, demoTermsAcceptedAt: now,
      demoDisclosureVersion: "genbridge-demo-v1-simulated", createdAt: new Date(START - 7 * DAY),
    },
  });
  for (const r of templateRoles) {
    const role = await prisma.role.create({ data: { id: gid("role", r.name.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")), tenantId: GB_DEMO.tenantId, name: r.name, description: `${r.description ?? ""} (copied for the simulated demo tenant; no permission changes)`, isSystem: true } });
    await prisma.rolePermission.createMany({ data: r.rolePermissions.map(({ permissionId }) => ({ roleId: role.id, permissionId })) });
  }
  const roleIds = new Map((await prisma.role.findMany({ where: { tenantId: GB_DEMO.tenantId } })).map((r) => [r.name, r.id]));
  const [adminHash, staffHash] = await Promise.all([bcrypt.hash(adminPassword, 12), bcrypt.hash(staffPassword, 12)]);

  const sites = {
    dbn: await prisma.site.create({ data: { id: gid("site", "dbn"), tenantId: GB_DEMO.tenantId, name: "Durban: Bayhead Depot", address: "Fictional depot, Bayhead, Durban" } }),
    jhb: await prisma.site.create({ data: { id: gid("site", "jhb"), tenantId: GB_DEMO.tenantId, name: "Johannesburg: City Deep DC", address: "Fictional DC, City Deep, Johannesburg" } }),
    pmb: await prisma.site.create({ data: { id: gid("site", "pmb"), tenantId: GB_DEMO.tenantId, name: "Pietermaritzburg: Willowton Yard", address: "Fictional yard, Willowton, Pietermaritzburg" } }),
  };
  const gates = {
    dbn: await prisma.gate.create({ data: { id: gid("gate", "dbn-main"), tenantId: GB_DEMO.tenantId, siteId: sites.dbn.id, name: "Bayhead Main Gate", direction: "BOTH" } }),
    dbnHeavy: await prisma.gate.create({ data: { id: gid("gate", "dbn-heavy"), tenantId: GB_DEMO.tenantId, siteId: sites.dbn.id, name: "Bayhead Heavy Vehicle Gate", direction: "BOTH" } }),
    jhb: await prisma.gate.create({ data: { id: gid("gate", "jhb"), tenantId: GB_DEMO.tenantId, siteId: sites.jhb.id, name: "City Deep Gate 1", direction: "BOTH" } }),
    pmb: await prisma.gate.create({ data: { id: gid("gate", "pmb"), tenantId: GB_DEMO.tenantId, siteId: sites.pmb.id, name: "Willowton Yard Gate", direction: "BOTH" } }),
  };

  const staff: Record<string, string> = {};
  for (const [local, roleName, name] of STAFF) {
    const id = gid("user", local);
    staff[local] = id;
    const gate = local === "gate.dbn" ? gates.dbn : local === "gate.dbnheavy" ? gates.dbnHeavy : local === "gate.jhb" ? gates.jhb : local === "gate.pmb" ? gates.pmb : null;
    await prisma.user.create({
      data: {
        id, tenantId: GB_DEMO.tenantId, roleId: roleIds.get(roleName)!, email: gbEmail(local), name: `${name} (simulated)`, employeeNumber: `GLF-S${String(Object.keys(staff).length).padStart(3, "0")}`,
        status: "ACTIVE", passwordHash: local === "admin" ? adminHash : staffHash, createdAt: new Date(START - 7 * DAY),
        approvalStatus: gate ? "APPROVED" : "NOT_REQUIRED", approvedAt: gate ? new Date(START - 6 * DAY) : null, approvalReason: gate ? "Simulated gate officer approved for duty." : null,
        assignedSiteId: gate?.siteId ?? null, assignedGateId: gate?.id ?? null,
      },
    });
  }
  await prisma.user.updateMany({ where: { tenantId: GB_DEMO.tenantId, assignedGateId: { not: null } }, data: { approvedByUserId: staff["supervisor1"] } });

  /* fleet + drivers */
  const fleet = buildFleet(rnd);
  const heavy = (t: TypeKey) => t === "articulated" || t === "box" || t === "tanker";
  const driverNames = [...PORTRAIT_NAMES, ...EXTRA_DRIVER_NAMES];
  const drivers = driverNames.map((name, i) => ({ id: gid("driver", String(i + 1).padStart(3, "0")), name, portrait: i < 18 ? `D${String(i + 1).padStart(2, "0")}.svg` : null }));
  // 42 vehicles have a permanent driver; 3 pool vehicles + driver changes use the 3 relief drivers (drivers 43–45).
  const assigned = fleet.filter((v) => !v.pool);
  const primaryOf = new Map<string, string>();
  assigned.forEach((v, i) => primaryOf.set(v.id, drivers[i].id));
  const relief = drivers.slice(42).map((d) => d.id);
  const heavyDriver = new Set(assigned.filter((v) => heavy(v.type)).map((v) => primaryOf.get(v.id)!));
  relief.forEach((d) => heavyDriver.add(d)); // relief drivers hold heavy licences
  // Articulated combinations need code EC; relief drivers cover the articulated fleet too.
  const ecDriver = new Set([...assigned.filter((v) => v.type === "articulated").map((v) => primaryOf.get(v.id)!), ...relief]);
  // PrDP demo states (days from now). Driver 1 (GLF-001, Scenario A) renews soon; driver 13 has not
  // driven since April (no vehicle), so an expired permit contradicts no trip.
  const PDP_DAYS: Record<number, number> = { 0: 16, 12: -48 };

  for (let i = 0; i < drivers.length; i++) {
    const d = drivers[i];
    const isHeavy = heavyDriver.has(d.id);
    const expiryDays = i === 7 ? 21 : i === 23 ? -9 : 300 + Math.floor(rnd() * 900);
    // Evaluated exactly as before (rnd() only when it was called before) so the history is unchanged.
    const pdpDefault = isHeavy ? (i === 3 ? 18 : 200 + Math.floor(rnd() * 500)) : null;
    const pdpExpiryDays = isHeavy ? (PDP_DAYS[i] ?? pdpDefault) : null;
    await prisma.driver.create({
      data: {
        id: d.id, tenantId: GB_DEMO.tenantId, name: d.name, employeeNumber: `GLF-D${String(i + 1).padStart(3, "0")}`, contactPhone: `+27 00 000 ${String(2000 + i)}`,
        department: isHeavy ? "Long haul / distribution" : i % 3 === 0 ? "Sales" : "Field services", status: "ACTIVE",
        licenceNumber: `SIM-LIC-${String(i + 1).padStart(5, "0")}`, licenceClass: ecDriver.has(d.id) ? "EC" : isHeavy ? (i % 2 ? "EC" : "C1") : "B", licenceIssueDate: new Date(NOW - (1500 + i * 30) * DAY),
        licenceExpiry: new Date(NOW + expiryDays * DAY), pdpStatus: isHeavy ? (pdpExpiryDays! < 0 ? "EXPIRED" : "VALID") : "NOT_REQUIRED", pdpNumber: isHeavy ? `SIM-PDP-${i + 1}` : null,
        pdpExpiry: pdpExpiryDays != null ? new Date(NOW + pdpExpiryDays * DAY) : null, authorisedVehicleClasses: [isHeavy ? "TRUCK" : "LIGHT_COMMERCIAL"],
        notes: "SIMULATED DEMO RECORD: fictional person.", createdAt: new Date(START - 5 * DAY),
      },
    });
  }
  // Two drivers have the Driver (Mobile) app login.
  for (const [local, idx] of [["driver.sipho", 0], ["driver.thandi", 3]] as const) {
    const u = await prisma.user.create({ data: { id: gid("user", local), tenantId: GB_DEMO.tenantId, roleId: roleIds.get("Driver (Mobile)")!, email: gbEmail(local), name: `${drivers[idx].name} (simulated)`, status: "ACTIVE", passwordHash: staffHash, createdAt: new Date(START) } });
    await prisma.driver.update({ where: { id: drivers[idx].id }, data: { userId: u.id } });
  }

  const ctx: Ctx = {
    rnd, staff, siteIds: { dbn: sites.dbn.id, jhb: sites.jhb.id, pmb: sites.pmb.id },
    gateBySite: { dbn: { id: gates.dbn.id, officer: staff["gate.dbn"] }, jhb: { id: gates.jhb.id, officer: staff["gate.jhb"] }, pmb: { id: gates.pmb.id, officer: staff["gate.pmb"] } },
    heavyGateDbn: { id: gates.dbnHeavy.id, officer: staff["gate.dbnheavy"] },
    items: [], rows: { movements: [], gates: [], results: [], exceptions: [], recons: [], discrepancies: [], telematics: [], audits: [], docs: [] }, seq: 0,
    telematicsFrom: NOW - 45 * DAY,
  };
  const templateRow = await prisma.inspectionTemplate.create({ data: { id: gid("template", "gate"), tenantId: GB_DEMO.tenantId, name: "Gate departure & return checklist", description: "Standard checklist (simulated demo)", isSystem: true, createdAt: new Date(START - 7 * DAY) } });
  const itemDefs = [
    ["licence", "DRIVER_AUTHORISATION", "Driver licence and PrDP sighted", null, null],
    ["reg", "VEHICLE_IDENTITY", "Registration and licence disc match", null, null],
    ["body", "EXTERIOR_CONDITION", "Body, mirrors and windscreen: no new damage", null, "HIGH"],
    ["lights", "LIGHTS", "Head, tail, brake and indicator lights", null, "MEDIUM"],
    ["tyres", "TYRES_WHEELS", "Tyres and wheel nuts visually sound", null, "HIGH"],
    ["odometer", "OPERATIONAL_INFO", "Odometer reading", "km", null],
    ["fuel", "OPERATIONAL_INFO", "Fuel level", "%", null],
    ["seal", "LOAD_VERIFICATION", "Seal number matches the approved trip", null, "HIGH"],
  ] as const;
  for (let i = 0; i < itemDefs.length; i++) {
    const [key, section, label, reading, severity] = itemDefs[i];
    const id = gid("item", key);
    await prisma.inspectionItem.create({ data: { id, templateId: templateRow.id, section, label, sortOrder: i + 1, responseType: reading ? "READING" : "CHECK", unit: reading, defaultExceptionSeverity: severity, requiresSupervisorApprovalOnFail: severity === "HIGH" } });
    ctx.items.push({ id, key, reading: reading ?? undefined, severity });
  }

  /* driver changes (effective-dated, never overlapping) */
  type Assignment = { vehicleId: string; driverId: string; from: number; to: number | null; reason: string; endReason: string | null };
  const assignments: Assignment[] = [];
  const changeAt = new Map<string, { at: number; to: string }>();
  [3, 12, 19, 28].forEach((vi, k) => {
    const v = assigned[vi];
    changeAt.set(v.id, { at: START + (90 + k * 60) * DAY, to: relief[k % relief.length] });
  });
  const reliefTakenFrom = new Map<string, number>(); // relief driver -> when they took a permanent vehicle
  for (const v of assigned) {
    const primary = primaryOf.get(v.id)!;
    const ch = changeAt.get(v.id);
    if (ch && !reliefTakenFrom.has(ch.to)) {
      assignments.push({ vehicleId: v.id, driverId: primary, from: START, to: ch.at, reason: "Primary driver (simulated)", endReason: "Driver moved to another depot (simulated)" });
      assignments.push({ vehicleId: v.id, driverId: ch.to, from: ch.at, to: null, reason: "Relief driver took over (simulated)", endReason: null });
      reliefTakenFrom.set(ch.to, ch.at);
    } else if (v.id === assigned[23].id) {
      changeAt.delete(v.id);
      assignments.push({ vehicleId: v.id, driverId: primary, from: START, to: NOW - 10 * DAY, reason: "Primary driver (simulated)", endReason: "Driver licence expired; vehicle unassigned pending renewal (simulated)" });
    } else {
      changeAt.delete(v.id);
      assignments.push({ vehicleId: v.id, driverId: primary, from: START, to: null, reason: "Primary driver (simulated)", endReason: null });
    }
  }
  const driverFor = (vehicleId: string, at: number) => assignments.find((a) => a.vehicleId === vehicleId && a.from <= at && (a.to == null || at < a.to))?.driverId ?? null;
  const busy = new Map<string, Array<[number, number]>>();
  const isFree = (d: string, a: number, b: number) => !(busy.get(d) ?? []).some(([x, y]) => a < y && x < b);
  const book = (d: string, a: number, b: number) => busy.set(d, [...(busy.get(d) ?? []), [a, b]]);
  const pickDriver = (v: VehicleSpec, a: number, b: number) => {
    const primary = v.pool ? null : driverFor(v.id, a);
    if (primary && isFree(primary, a, b)) return primary;
    // Relief drivers cover pool vehicles while they are not yet permanently assigned elsewhere.
    for (const r of relief) if ((reliefTakenFrom.get(r) ?? Infinity) > b && isFree(r, a, b)) return r;
    return null;
  };

  /* timelines */
  const vehicleState = new Map<string, { at: SiteKey; free: number; odo: number; fuel: number; lastService: number; lastServiceOdo: number; services: number }>();
  for (const v of fleet) {
    const odo = (heavy(v.type) ? 180_000 : 30_000) + Math.floor(rnd() * (heavy(v.type) ? 250_000 : 80_000));
    vehicleState.set(v.id, { at: v.home, free: START, odo, fuel: 90, lastService: START - Math.floor(rnd() * 100) * DAY, lastServiceOdo: odo - Math.floor(rnd() * SERVICE_KM[v.type] * 0.8), services: 0 });
  }
  const SCEN_A = fleet.find((v) => v.type === "articulated" && v.home === "dbn")!; // GLF-001
  const SCEN_B = fleet.filter((v) => v.type === "sedan" && v.home === "dbn")[0];
  const SCEN_C = fleet.filter((v) => v.type === "doublecab" && v.home === "pmb")[0];
  const LIVE_DEMO_IDLE = new Set([fleet.filter((v) => v.type === "doublecab" && v.home === "dbn")[0].id, fleet.filter((v) => v.type === "sedan" && v.home === "dbn")[1].id]);
  // History runs to ~14 h before the run; Scenario A's truck stops earlier so it can be repositioned to Durban.
  const historyEnd = NOW - 14 * H;
  // Vehicles parked for a recorded reason: no trips after that date, so no record contradicts it.
  //  - fleet idx 41: roadworthy expired 6 days ago (parked awaiting re-test)
  //  - driver 24's vehicle: driver's licence expired 9 days ago (vehicle unassigned since)
  const parkedFrom = new Map<string, number>([[fleet[40].id, NOW - 20 * DAY], [assigned[23].id, NOW - 10 * DAY]]);
  const serviceDocs: Row[] = [];

  log("Generating twelve months of simulated operations…");
  for (const v of fleet) {
    const st = vehicleState.get(v.id)!;
    let day = START;
    while (true) {
      // next candidate departure day/time
      const d = new Date(Math.max(day, st.free + (heavy(v.type) ? 8 * H : 10 * H)));
      const local = new Date(d.getTime() + 2 * H); // SAST = UTC+2
      const dow = local.getUTCDay();
      const hourLocal = v.type === "articulated" || v.type === "tanker" ? 4 + rnd() * 4 : v.type === "minibus" ? 5.5 + rnd() : v.type === "sedan" ? 7.5 + rnd() : 6.5 + rnd() * 2.5;
      const dayStartUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - 2 * H; // SAST midnight, as a UTC instant
      const depart = dayStartUtc + hourLocal * H;
      if (depart < st.free + (heavy(v.type) ? 8 * H : 10 * H)) { day = dayStartUtc + DAY; continue; }
      const endFor = Math.min(v.id === SCEN_A.id ? NOW - 40 * H : historyEnd, parkedFrom.get(v.id) ?? Infinity);
      if (depart > endFor) break;
      const weekend = dow === 0 || dow === 6;
      const tripProb = { articulated: 0.45, box: 0.52, tanker: 0.42, bakkie: 0.45, doublecab: 0.45, van: 0.5, minibus: 0.5, sedan: 0.6, suv: 0.32 }[v.type] // tuned for ~5 500 trips/year;
      if ((weekend && !(v.type === "articulated" && dow === 6)) || rnd() > tripProb) { day = dayStartUtc + DAY; continue; }

      // maintenance due?
      const due = st.odo - st.lastServiceOdo >= SERVICE_KM[v.type] || depart - st.lastService > 120 * DAY;
      let plan = due ? maintenancePlan(st.at === "jhb" ? "jhb" : st.at === "pmb" ? "pmb" : "dbn", rnd, `${Math.round(st.odo / 1000)} 000 km service`) : planFor(v, st.at, rnd);
      if (plan.to !== st.at && plan.type !== "SITE_TRANSFER") plan = { ...plan, to: st.at };
      let arrive = depart + plan.durationMs;
      const late = rnd() < 0.07 && plan.type !== "MAINTENANCE";
      if (late) arrive += (TOLERANCE_MIN + 30 + rnd() * 150) * MIN;
      else arrive -= rnd() * 0.08 * plan.durationMs;
      if (arrive > endFor) break;
      const driverId = pickDriver(v, depart - 30 * MIN, arrive + 30 * MIN);
      if (!driverId) { day = dayStartUtc + DAY; continue; }
      book(driverId, depart - 30 * MIN, arrive + 30 * MIN);

      const denied = plan.type !== "MAINTENANCE" && rnd() < 0.008;
      const returnFail: "body" | "tyres" | undefined = !denied && plan.type !== "MAINTENANCE" && rnd() < 0.02 ? (rnd() < 0.6 ? "body" : "tyres") : undefined;
      const res = writeTrip(ctx, {
        v, driverId, from: st.at, plan, depart, arrive: denied ? null : arrive, state: denied ? "DENIED" : "COMPLETED", odoStart: st.odo, fuelStart: st.fuel,
        departFail: denied ? (rnd() < 0.5 ? "tyres" : "lights") : undefined, returnFail, failResolvedAt: returnFail ? arrive + (3 + rnd() * 30) * H : undefined, now: NOW,
      });
      if (denied) {
        st.free = depart + 1 * H;
        // A denied vehicle goes to the workshop the next morning.
        const rep = maintenancePlan(st.at, rnd, "repair after failed pre-trip inspection");
        const rDepart = dayStartUtc + DAY + 8 * H;
        const rArrive = rDepart + rep.durationMs;
        const rDriver = pickDriver(v, rDepart - 30 * MIN, rArrive + 30 * MIN);
        if (rArrive < historyEnd && rDriver) {
          book(rDriver, rDepart - 30 * MIN, rArrive + 30 * MIN);
          const r2 = writeTrip(ctx, { v, driverId: rDriver, from: st.at, plan: rep, depart: rDepart, arrive: rArrive, state: "COMPLETED", odoStart: st.odo, fuelStart: st.fuel, now: NOW });
          st.odo = r2.odoEnd; st.fuel = 92; st.free = rArrive;
          serviceDocs.push({ vehicleId: v.id, at: rArrive, odo: st.odo, kind: "Repair after failed pre-trip inspection" });
        }
        day = st.free;
        continue;
      }
      st.odo = res.odoEnd;
      st.fuel = 70 + Math.round(rnd() * 30); // refuelled between trips (fuel transactions are not modelled)
      st.at = plan.to;
      st.free = arrive;
      if (plan.type === "MAINTENANCE") { st.lastService = arrive; st.lastServiceOdo = st.odo; st.services += 1; serviceDocs.push({ vehicleId: v.id, at: arrive, odo: st.odo, kind: `${Math.round(st.odo / 1000)} 000 km service` }); }
      day = arrive;
    }
  }

  /* current operational picture ("now") */
  log("Placing the current (simulated) operational picture…");
  const nowTrip = (v: VehicleSpec, plan: Plan, depart: number, state: TripInput["state"], scenario?: string, opts: Partial<TripInput> = {}) => {
    const st = vehicleState.get(v.id)!;
    if (depart < st.free + 2 * H) throw new Error(`Current trip for ${v.fleet} would overlap its history.`);
    const end = opts.arrive ?? depart + plan.durationMs;
    const until = state === "COMPLETED" ? end : Math.max(end, NOW);
    const driverId = pickDriver(v, depart - 30 * MIN, until + 30 * MIN);
    if (!driverId) throw new Error(`No free driver for ${v.fleet}`);
    book(driverId, depart - 30 * MIN, until + 30 * MIN);
    const res = writeTrip(ctx, { v, driverId, from: st.at, plan, depart, arrive: opts.arrive ?? null, state, odoStart: st.odo, fuelStart: 95, scenario, now: NOW, ...opts });
    if (state === "COMPLETED") { st.odo = res.odoEnd; st.at = plan.to; st.free = end; } else st.free = Math.max(end, NOW);
    return res;
  };
  const ensureAt = (v: VehicleSpec, site: SiteKey) => {
    const st = vehicleState.get(v.id)!;
    if (st.at === site) return;
    const p = planFor(v, st.at, () => 0.1); // first branch = transfer leg toward the other depot
    const depart = Math.max(st.free + 10 * H, NOW - 28 * H);
    nowTrip(v, p, depart, "COMPLETED", undefined, { arrive: depart + p.durationMs });
  };
  // Scenario A: Durban → Johannesburg, departed this morning.
  ensureAt(SCEN_A, "dbn");
  nowTrip(SCEN_A, { ...planFor(SCEN_A, "dbn", () => 0.1), cargo: "26 pallets canned foods · 29.6 t · manifest MF-SCEN-A (simulated)" }, NOW - 4 * H, "IN_PROGRESS", "Scenario A");
  // Scenario B: sales rep's client day in Durban.
  {
    const stops: PlaceKey[] = ["westville", "pinetown", "umhlanga", "ballito"];
    const pts: LatLng[] = [PLACES.durbanDepot.at, ...stops.map((s) => PLACES[s].at), PLACES.durbanDepot.at];
    const km = Math.round(pts.slice(1).reduce((a, p, i) => a + haversineKm(pts[i], p), 0) * 1.3);
    nowTrip(SCEN_B, { type: "SALES_VISIT", km, path: pts, label: "Client visits, Durban metro (illustrative)", destination: "Client visits: Westville, Pinetown, Umhlanga, Ballito (simulated)", to: "dbn", durationMs: 7.5 * H, cargo: null, illustrative: "Client visits, Durban metro (illustrative)", stops: 4 }, NOW - 3 * H, "IN_PROGRESS", "Scenario B");
  }
  // Scenario C: service team call-out from Pietermaritzburg.
  nowTrip(SCEN_C, { ...planFor(SCEN_C, "pmb", () => 0.1), destination: "Fictional municipal pump station, Howick (simulated)" }, NOW - 2 * H, "IN_PROGRESS", "Scenario C");
  // Other live states.
  const pickIdle = (type: TypeKey, departAt: number, site?: SiteKey, skip: Set<string> = new Set()) => fleet.find((v) => v.type === type && (!site || vehicleState.get(v.id)!.at === site) && ![SCEN_A, SCEN_B, SCEN_C].includes(v) && !LIVE_DEMO_IDLE.has(v.id) && !parkedFrom.has(v.id) && !skip.has(v.id) && vehicleState.get(v.id)!.free <= Math.min(departAt, NOW) - 3 * H);
  const used = new Set<string>();
  const live = (type: TypeKey, departAt: number, fn: (v: VehicleSpec, at: number) => void, site?: SiteKey) => { const v = pickIdle(type, departAt, site, used); if (v) { used.add(v.id); fn(v, departAt); } };
  live("tanker", NOW - 2.5 * H, (v, at) => nowTrip(v, planFor(v, vehicleState.get(v.id)!.at, () => 0.2), at, "IN_PROGRESS"));
  live("box", NOW - 7.5 * H, (v, at) => nowTrip(v, { ...planFor(v, vehicleState.get(v.id)!.at, () => 0.2), durationMs: 5 * H }, at, "IN_PROGRESS")); // overdue
  live("van", NOW - 1.5 * H, (v, at) => nowTrip(v, planFor(v, vehicleState.get(v.id)!.at, () => 0.5), at, "IN_PROGRESS"));
  live("box", NOW - 10 * MIN, (v, at) => nowTrip(v, planFor(v, vehicleState.get(v.id)!.at, () => 0.5), at, "AT_GATE_OUT"), "dbn");
  live("articulated", NOW + 1.5 * H, (v, at) => nowTrip(v, planFor(v, vehicleState.get(v.id)!.at, () => 0.1), at, "APPROVED"));
  live("van", NOW + 2 * H, (v, at) => nowTrip(v, planFor(v, vehicleState.get(v.id)!.at, () => 0.5), at, "APPROVED"));
  live("articulated", NOW + 3 * H, (v, at) => nowTrip(v, planFor(v, vehicleState.get(v.id)!.at, () => 0.9), at, "SUBMITTED"));
  live("bakkie", NOW - 6 * H, (v, at) => nowTrip(v, planFor(v, vehicleState.get(v.id)!.at, () => 0.3), at, "HELD_AT_RETURN", undefined, { returnFail: "body" }));
  const lockouts: string[] = [];
  live("articulated", NOW - 26 * H, (v, at) => { nowTrip(v, maintenancePlan(vehicleState.get(v.id)!.at, rnd, "gearbox repair"), at, "IN_PROGRESS"); lockouts.push(v.id); });
  live("suv", NOW - 20 * H, (v, at) => { nowTrip(v, maintenancePlan(vehicleState.get(v.id)!.at, rnd, "brake and suspension repair"), at, "IN_PROGRESS"); lockouts.push(v.id); });

  /* parked vehicles still report: one simulated ping at their current depot */
  const outNow = new Set(ctx.rows.movements.filter((m) => m.status === "IN_PROGRESS").map((m) => m.vehicleId as string));
  for (const v of fleet) {
    if (outNow.has(v.id)) continue;
    const st = vehicleState.get(v.id)!;
    const base = PLACES[SITE_PLACE[st.at]].at;
    const at = NOW - (5 + Math.floor(rnd() * 45)) * MIN;
    ctx.rows.telematics.push({
      id: gid("tele", `parked-${v.idx}`), tenantId: GB_DEMO.tenantId, vehicleId: v.id, source: "SYNTHETIC", latitude: base[0] + (rnd() - 0.5) * 0.004, longitude: base[1] + (rnd() - 0.5) * 0.004,
      speedKmh: 0, headingDegrees: null, ignitionOn: false, odometerKm: st.odo, recordedAt: new Date(at), receivedAt: new Date(at), normalizedAt: new Date(at), providerId: "demo-simulator",
      freshness: "FRESH", mappingState: "MAPPED", confidenceLimitations: `Simulated parked position at ${PLACES[SITE_PLACE[st.at]].name}; not a GPS fix.`, isSynthetic: true,
    });
  }

  /* vehicles + compliance docs */
  log("Writing vehicles, assignments and compliance records…");
  const expiryPlan = (v: VehicleSpec) => ({
    // 22 = Example C double cab (renewal due); 41 = parked SUV, disc lapsed after it was parked.
    disc: v.idx === 9 ? 12 : v.idx === 22 ? 10 : v.idx === 27 ? 25 : v.idx === 41 ? -3 : 60 + ((v.idx * 37) % 300),
    roadworthy: v.idx === 41 ? -6 : v.idx === 14 ? 20 : 90 + ((v.idx * 53) % 260),
    insurance: v.idx === 33 ? 15 : 120 + ((v.idx * 29) % 240),
  });
  const vehicleRows = fleet.map((v) => {
    const st = vehicleState.get(v.id)!;
    const e = expiryPlan(v);
    return {
      id: v.id, tenantId: GB_DEMO.tenantId, fleetNumber: v.fleet, registrationNumber: v.reg, vin: `SIMVIN${String(v.idx).padStart(11, "0")}`, make: v.make, model: v.model, year: v.year, colour: v.colour,
      category: CATEGORY[v.type], bodyType: BODY[v.type], fuelType: v.type === "sedan" || v.type === "suv" ? "PETROL" : "DIESEL", tankCapacityLitres: TANK_L[v.type], fuelConsumptionLper100km: LITRES_PER_100[v.type],
      carryingCapacityTonnes: v.capacity, odometerReading: st.odo, fuelLevelPercent: null, department: v.type === "sedan" ? "Sales" : heavy(v.type) ? "Distribution" : v.type === "suv" || v.type === "minibus" ? "Management / staff transport" : "Field services",
      serviceIntervalKm: SERVICE_KM[v.type], nextServiceOdometer: st.lastServiceOdo + SERVICE_KM[v.type], nextServiceDate: new Date(st.lastService + 120 * DAY),
      licenceDiscExpiry: new Date(NOW + e.disc * DAY), roadworthyExpiry: new Date(NOW + e.roadworthy * DAY), insuranceExpiry: new Date(NOW + e.insurance * DAY),
      gpsProvider: "Demo simulator (synthetic positions)", gpsDeviceReference: `SIM-${v.fleet}`, gpsStatus: "ACTIVE", gpsLastCommunicationAt: new Date(NOW - 5 * MIN),
      operationalStatus: lockouts.includes(v.id) ? "WORKSHOP_LOCKOUT" : "OPERATIONAL", assignedDriverId: v.pool ? null : driverFor(v.id, NOW),
      createdAt: new Date(START - 6 * DAY), updatedAt: new Date(NOW - H),
    };
  });
  await prisma.vehicle.createMany({ data: vehicleRows as Prisma.VehicleCreateManyInput[] });
  await prisma.driverVehicleAssignment.createMany({
    data: assignments.map((a, i) => ({ id: gid("assignment", i + 1), tenantId: GB_DEMO.tenantId, vehicleId: a.vehicleId, driverId: a.driverId, effectiveFrom: new Date(a.from), effectiveTo: a.to ? new Date(a.to) : null, status: a.to ? "ENDED" : "ACTIVE", reason: a.reason, endReason: a.endReason, assignedByUserId: staff["fleet"], endedByUserId: a.to ? staff["fleet"] : null, createdAt: new Date(a.from), updatedAt: new Date(a.to ?? a.from) })),
  });
  for (const v of fleet) {
    const e = expiryPlan(v);
    for (const [type, days, issuer] of [["VEHICLE_LICENCE", e.disc, "Fictional licensing office"], ["ROADWORTHY_CERTIFICATE", e.roadworthy, "Fictional testing station"], ["INSURANCE", e.insurance, "Fictional insurer"]] as const) {
      ctx.rows.docs.push({ id: gid("doc", `${v.fleet}-${type}`), tenantId: GB_DEMO.tenantId, ownerType: "VEHICLE", vehicleId: v.id, documentType: type, documentNumber: `SIM-${type.slice(0, 3)}-${v.idx}`, issueDate: new Date(NOW + (days - 365) * DAY), expiryDate: new Date(NOW + days * DAY), issuer, notes: "Simulated document record (no attachment).", verificationStatus: "VERIFIED", verifiedById: staff["fleet"], verifiedAt: new Date(NOW + (days - 360) * DAY) });
    }
  }
  serviceDocs.forEach((s, i) => ctx.rows.docs.push({ id: gid("doc", `svc-${i + 1}`), tenantId: GB_DEMO.tenantId, ownerType: "VEHICLE", vehicleId: s.vehicleId, documentType: "SERVICE_INVOICE", documentNumber: `SIM-SVC-${10000 + i}`, issueDate: new Date(s.at as number), expiryDate: null, issuer: "Fictional workshop", notes: `Simulated service record: ${s.kind} at ${(s.odo as number).toLocaleString("en-ZA")} km. Amounts are not modelled.`, verificationStatus: "VERIFIED", verifiedById: staff["fleet"], verifiedAt: new Date((s.at as number) + DAY) }));
  const driverRows = await prisma.driver.findMany({ where: { tenantId: GB_DEMO.tenantId } });
  for (const d of driverRows) {
    ctx.rows.docs.push({ id: gid("doc", `${d.id}-lic`), tenantId: GB_DEMO.tenantId, ownerType: "DRIVER", driverId: d.id, documentType: "DRIVER_LICENCE", documentNumber: d.licenceNumber, issueDate: d.licenceIssueDate, expiryDate: d.licenceExpiry, issuer: "Fictional licensing office", notes: "Simulated document record (no attachment).", verificationStatus: "VERIFIED", verifiedById: staff["fleet"], verifiedAt: new Date(START) });
    if (d.pdpExpiry) ctx.rows.docs.push({ id: gid("doc", `${d.id}-pdp`), tenantId: GB_DEMO.tenantId, ownerType: "DRIVER", driverId: d.id, documentType: "PDP", documentNumber: d.pdpNumber, issueDate: new Date(d.pdpExpiry.getTime() - 730 * DAY), expiryDate: d.pdpExpiry, issuer: "Fictional licensing office", notes: "Simulated document record (no attachment).", verificationStatus: "VERIFIED", verifiedById: staff["fleet"], verifiedAt: new Date(START) });
  }

  log(`Inserting ${ctx.rows.movements.length} trips, ${ctx.rows.gates.length} gate events, ${ctx.rows.results.length} checklist results, ${ctx.rows.telematics.length} simulated positions, ${ctx.rows.audits.length} audit entries…`);
  await insertChunks(prisma, "movementAuthorisation", ctx.rows.movements);
  await insertChunks(prisma, "gateEvent", ctx.rows.gates);
  await insertChunks(prisma, "gateEventInspectionItem", ctx.rows.results, 4000);
  await insertChunks(prisma, "exception", ctx.rows.exceptions);
  await insertChunks(prisma, "reconciliation", ctx.rows.recons);
  await insertChunks(prisma, "reconciliationDiscrepancy", ctx.rows.discrepancies);
  await insertChunks(prisma, "telematicsEvent", ctx.rows.telematics, 4000);
  await insertChunks(prisma, "complianceDocument", ctx.rows.docs);
  await insertChunks(prisma, "auditLog", ctx.rows.audits, 4000);

  log("Attaching illustrated driver portraits (18)…");
  const root = path.resolve(process.cwd(), STORAGE_LOCAL_PATH);
  for (const d of drivers.filter((x) => x.portrait)) {
    const contents = await sharp(path.join(PORTRAIT_DIR, d.portrait!)).resize(240, 240).png().toBuffer();
    const storageKey = `${GB_DEMO.tenantId}/driver-portrait-${d.id}.png`;
    const target = path.resolve(root, storageKey);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, contents);
    await fs.writeFile(`${target}.meta.json`, JSON.stringify({ contentType: "image/png" }));
    const asset = await prisma.mediaAsset.create({
      data: {
        id: gid("media", d.id), tenantId: GB_DEMO.tenantId, ownerType: "DRIVER_PORTRAIT", ownerId: d.id, capturedByUserId: staff["admin"], capturedAt: now, fileName: `driver-portrait-${d.id}.png`,
        contentType: "image/png", fileSizeBytes: contents.byteLength, storageKey, checksumSha256: crypto.createHash("sha256").update(contents).digest("hex"), idempotencyKey: `genbridge-demo:portrait:${d.id}`,
        category: "DRIVER_PORTRAIT", uploadStatus: "READY", captureMetadata: { simulatedDemo: true, illustration: true, containsRealPerson: false },
      },
    });
    await prisma.driver.update({ where: { id: d.id }, data: { portraitMediaAssetId: asset.id } });
  }
  await prisma.auditLog.create({ data: { tenantId: GB_DEMO.tenantId, userId: null, action: "genbridgeDemo.seeded", entityType: "Tenant", entityId: GB_DEMO.tenantId, reason: `${SIM}: tenant loaded by npm run genbridge-demo:reset. All records in this tenant are simulated.` } });

  return {
    vehicles: fleet.length, drivers: drivers.length, users: STAFF.length + 2, trips: ctx.rows.movements.length, gateEvents: ctx.rows.gates.length, inspections: ctx.rows.results.length,
    exceptions: ctx.rows.exceptions.length, telematics: ctx.rows.telematics.length, audits: ctx.rows.audits.length, from: new Date(START).toISOString().slice(0, 10), to: now.toISOString().slice(0, 10),
  };
}

/** Re-reads the tenant from the database and checks the integrity rules. Returns a list of problems (empty = clean). */
export async function verifyGenBridgeDemo(prisma: PrismaClient): Promise<{ problems: string[]; counts: Record<string, number> }> {
  const T = GB_DEMO.tenantId;
  const problems: string[] = [];
  const q = <R>(sql: string) => prisma.$queryRawUnsafe<R[]>(sql, T);
  const one = async (label: string, sql: string) => {
    const rows = await q<{ n: bigint }>(sql);
    const n = Number(rows[0]?.n ?? 0);
    if (n > 0) problems.push(`${label}: ${n}`);
  };
  await one("overlapping trips for one vehicle", `select count(*) n from movement_authorisations a join movement_authorisations b on a."vehicleId"=b."vehicleId" and a.id<b.id and a."tenantId"=$1 and b."tenantId"=$1 and a.status in ('COMPLETED','IN_PROGRESS') and b.status in ('COMPLETED','IN_PROGRESS') join gate_events ao on ao."movementAuthorisationId"=a.id and ao.direction='EXIT' and ao.decision='CLEARED' join gate_events bo on bo."movementAuthorisationId"=b.id and bo.direction='EXIT' and bo.decision='CLEARED' left join gate_events ai on ai."movementAuthorisationId"=a.id and ai.direction='ENTRY' left join gate_events bi on bi."movementAuthorisationId"=b.id and bi.direction='ENTRY' where ao."startedAt" < coalesce(bi."startedAt", now()) and bo."startedAt" < coalesce(ai."startedAt", now())`);
  await one("overlapping trips for one driver", `select count(*) n from movement_authorisations a join movement_authorisations b on a."driverId"=b."driverId" and a.id<b.id and a."tenantId"=$1 and b."tenantId"=$1 and a.status in ('COMPLETED','IN_PROGRESS') and b.status in ('COMPLETED','IN_PROGRESS') join gate_events ao on ao."movementAuthorisationId"=a.id and ao.direction='EXIT' and ao.decision='CLEARED' join gate_events bo on bo."movementAuthorisationId"=b.id and bo.direction='EXIT' and bo.decision='CLEARED' left join gate_events ai on ai."movementAuthorisationId"=a.id and ai.direction='ENTRY' left join gate_events bi on bi."movementAuthorisationId"=b.id and bi.direction='ENTRY' where ao."startedAt" < coalesce(bi."startedAt", now()) and bo."startedAt" < coalesce(ai."startedAt", now())`);
  await one("completed trips without cleared departure+return", `select count(*) n from movement_authorisations m where m."tenantId"=$1 and m.status='COMPLETED' and (select count(*) from gate_events g where g."movementAuthorisationId"=m.id and g.status='COMPLETED' and g.decision='CLEARED') <> 2`);
  await one("non-positive trip distance", `select count(*) n from reconciliations r where r."tenantId"=$1 and (r."kmTravelled" is null or r."kmTravelled" <= 0 or r."returnOdometer" <= r."departureOdometer")`);
  await one("fuel rising during a trip", `select count(*) n from reconciliations r where r."tenantId"=$1 and r."returnFuelPercent" > r."departureFuelPercent"`);
  await one("return before departure", `select count(*) n from gate_events o join gate_events i on i."movementAuthorisationId"=o."movementAuthorisationId" and o.direction='EXIT' and i.direction='ENTRY' where o."tenantId"=$1 and i."startedAt" <= o."completedAt"`);
  await one("odometer going backwards between consecutive trips", `select count(*) n from (select r."departureOdometer", lag(r."returnOdometer") over (partition by m."vehicleId" order by m."expectedDepartureAt") prev from reconciliations r join movement_authorisations m on m.id=r."movementAuthorisationId" where r."tenantId"=$1) x where x."departureOdometer" < x.prev`);
  await one("overlapping driver assignments", `select count(*) n from driver_vehicle_assignments a join driver_vehicle_assignments b on a.id<b.id and a."tenantId"=$1 and b."tenantId"=$1 and (a."vehicleId"=b."vehicleId" or a."driverId"=b."driverId") and a."effectiveFrom" < coalesce(b."effectiveTo", 'infinity') and b."effectiveFrom" < coalesce(a."effectiveTo", 'infinity')`);
  await one("gate events with incomplete checklists", `select count(*) n from gate_events g where g."tenantId"=$1 and g.status='COMPLETED' and (select count(*) from gate_event_inspection_items r where r."gateEventId"=g.id) <> 8`);
  await one("self-resolved exceptions", `select count(*) n from exceptions e where e."tenantId"=$1 and e."resolvedByUserId" = e."raisedByUserId"`);
  await one("self-approved trips", `select count(*) n from movement_authorisations m where m."tenantId"=$1 and m."approverUserId" = m."requesterUserId"`);
  await one("timestamps in the future (except planned trips)", `select count(*) n from gate_events g where g."tenantId"=$1 and g."startedAt" > now()`);
  await one("trips after the driver's licence or PrDP expiry", `select count(*) n from movement_authorisations m join drivers d on d.id=m."driverId" join gate_events g on g."movementAuthorisationId"=m.id and g.direction='EXIT' and g.decision='CLEARED' where m."tenantId"=$1 and (g."startedAt" > d."licenceExpiry" or g."startedAt" > d."pdpExpiry")`);
  await one("trips after the vehicle's licence disc or roadworthy expiry", `select count(*) n from movement_authorisations m join vehicles v on v.id=m."vehicleId" join gate_events g on g."movementAuthorisationId"=m.id and g.direction='EXIT' and g.decision='CLEARED' where m."tenantId"=$1 and (g."startedAt" > v."licenceDiscExpiry" or g."startedAt" > v."roadworthyExpiry")`);
  await one("non-synthetic positions",`select count(*) n from telematics_events t where t."tenantId"=$1 and t."isSynthetic" = false`);
  const counts: Record<string, number> = {};
  for (const [k, sql] of Object.entries({
    vehicles: `select count(*) n from vehicles where "tenantId"=$1`, drivers: `select count(*) n from drivers where "tenantId"=$1`, users: `select count(*) n from users where "tenantId"=$1`,
    tripsCompleted: `select count(*) n from movement_authorisations where "tenantId"=$1 and status='COMPLETED'`, tripsAll: `select count(*) n from movement_authorisations where "tenantId"=$1`,
    gateEvents: `select count(*) n from gate_events where "tenantId"=$1`, checklistResults: `select count(*) n from gate_event_inspection_items where "tenantId"=$1`,
    exceptions: `select count(*) n from exceptions where "tenantId"=$1`, openExceptions: `select count(*) n from exceptions where "tenantId"=$1 and "resolvedAt" is null`,
    simulatedPositions: `select count(*) n from telematics_events where "tenantId"=$1`, auditEntries: `select count(*) n from audit_logs where "tenantId"=$1`, complianceDocuments: `select count(*) n from compliance_documents where "tenantId"=$1`,
  })) counts[k] = Number((await q<{ n: bigint }>(sql))[0].n);
  return { problems, counts };
}
