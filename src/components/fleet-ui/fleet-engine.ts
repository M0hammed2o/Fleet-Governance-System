/* ==========================================================
   Fleet Governance by GenBridge: Dashboard + Vehicles screens.
   Ported from the approved v0.3 prototype (js/app.js): markup,
   class names and interactions are kept as designed. Integration
   changes: data comes from /api/fleet-governance (the tenant's
   real records), navigation goes through the app router, actions
   link to the real modules instead of toasts, and telemetry or
   readings the platform does not capture show an explicit
   "not available" state instead of demonstration values.
   ========================================================== */
import type {
  FleetAlertView,
  FleetCheck,
  FleetDriverView,
  FleetGateEventView,
  FleetPerformanceView,
  FleetStatus,
  FleetVehicleView,
} from "@/lib/repositories/fleet-overview-repository";
import { FLEET_TYPES, FLEET_TYPE_ORDER, type FleetTypeKey } from "@/lib/fleet-ui/vehicle-types";
import { VEHICLE_RENDER_ANCHORS } from "./vehicle-render-anchors";
import { icon as I } from "./icons";

export interface FleetOverviewData {
  tenant: { name: string; demo: boolean };
  generatedAt: string;
  vehicles: FleetVehicleView[];
  drivers: Record<string, FleetDriverView>;
  alerts: FleetAlertView[];
  alertsOpen: number;
  alertsCritical: number;
  gateEvents: FleetGateEventView[];
  kpis: { active: number; total: number; atGate: number; compliance: number };
  user: { name: string; role: string; initials: string };
  can: { createMovement: boolean; createVehicle: boolean; viewGate: boolean; exportReports: boolean; viewAudit: boolean; viewMedia: boolean; viewDrivers: boolean };
}

export interface FleetTrendsData {
  months: Array<{ month: string; label: string; trips: number; km: number; utilisation: number; downtimeDays: number; exceptions: number }>;
  totals: { trips: number; km: number; downtimeDays: number; exceptions: number; avgUtilisation: number };
  fleetSize: number;
  maintenanceDue: Array<{ id: string; code: string; reg: string; model: string; reason: string }>;
  overdueInspections: Array<{ id: string; code: string; reg: string; model: string; lastInspection: string | null }>;
  expiring: Array<{ id: string; code: string; reg: string; model: string; document: string; expiry: string; expired: boolean }>;
  highUtilisation: Array<{ id: string; code: string; reg: string; model: string; km: number; trips: number; days: number }>;
  mix: Array<{ type: string; label: string; vehicles: number; km30: number; trips30: number }>;
  scenarios: Array<{ id: string; vehicleId: string; referenceCode: string; label: string; purpose: string | null; destination: string | null }>;
  definitions: Record<string, string>;
}

/** Estimated / simulated fuel overview (demo tenant only). Cost fields are absent for non-financial roles. */
export interface FleetFuelData {
  estimated: true;
  includesCost: boolean;
  last30: { litres: number; km: number; costZar?: number; costPerKm?: number | null };
  months: Array<{ month: string; label: string; litres: number; km: number; costZar?: number; costPerKm?: number | null }>;
  groups: Array<{ key: string; label: string; vehicles: number; km30: number; litres30: number; expectedLper100: number | null; estimatedLper100: number | null; costZar30?: number; costPerKm?: number | null }>;
  topConsumers: FleetFuelVehicle[];
  flagged: FleetFuelVehicle[];
  examples: Array<FleetFuelVehicle & { label: string }>;
  scenario: { code: string; note: string };
  prices?: Array<{ month: string; label: string; diesel: number; petrol: number }>;
  definitions: Record<string, string>;
}
interface FleetFuelVehicle { id: string; code: string; model: string; litres30: number; km30: number; estimatedLper100: number | null; expectedLper100: number | null; variancePct: number | null; flagged: boolean; simulatedScenario: boolean; costZar30?: number; costPerKm?: number | null }

export interface MountOptions {
  route: "dashboard" | "vehicles";
  data: FleetOverviewData;
  perf: FleetPerformanceView;
  trends?: FleetTrendsData | null;
  fuel?: FleetFuelData | null;
  selectedId?: string | null;
  initialQuery?: string;
  navigate: (href: string) => void;
  loadPerformance: (range: "7d" | "30d" | "90d") => Promise<FleetPerformanceView>;
}

type DrawerState = { kind: "vehicle" | "driver"; id: string } | null;

const ASSET_BASE = "/fleet-ui";

export function mountFleetUI(root: HTMLElement, opts: MountOptions): () => void {
  const D = opts.data;
  let perf = opts.perf;

  /* ---------------- state ---------------- */
  const S = {
    route: opts.route,
    selectedId: (opts.selectedId && D.vehicles.some((v) => v.id === opts.selectedId) ? opts.selectedId : null) ?? pickDefaultVehicle(),
    hotspots: true,
    focus: "full" as "full" | "front" | "rear",
    openHotspot: null as string | null,
    perfRange: "7d" as "7d" | "30d" | "90d",
    menu: null as string | null,
    swap: false,
    v: { filter: "all", type: "all", q: opts.initialQuery ?? "", sort: "status", view: "grid", page: 1, selected: null as string | null, perPage: 8 },
    drawer: null as DrawerState,
    drawerTab: "overview",
    toast: null as { msg: string; icon: string; id: number } | null,
  };

  function pickDefaultVehicle(): string | null {
    const rank: Record<FleetStatus, number> = { issue: 0, delayed: 1, on_route: 2, at_gate: 3, loading: 4, idle: 5 };
    const sorted = [...D.vehicles].sort((a, b) => rank[a.status] - rank[b.status]);
    return sorted[0]?.id ?? null;
  }

  /* ---------------- helpers ---------------- */
  const esc = (s: unknown) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
  const nf = (n: number, d = 0) => {
    const [i, f] = Number(n).toFixed(d).split(".");
    return i.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (f ? "." + f : "");
  };
  const veh = (id: string | null) => D.vehicles.find((v) => v.id === id) ?? null;
  const drv = (v: FleetVehicleView) => (v.driver && D.drivers[v.driver]) || null;
  const T = (v: FleetVehicleView) => (v.type ? FLEET_TYPES[v.type] : null);
  const G = (v: FleetVehicleView) => T(v)?.group ?? null;
  const typeShort = (v: FleetVehicleView) => T(v)?.short ?? "Type not set";
  const STATUS: Record<FleetStatus, { label: string; dot: string; rank: number }> = {
    on_route: { label: "On route", dot: "#127A42", rank: 4 },
    loading: { label: "Preparing", dot: "#1F4EC0", rank: 3 },
    at_gate: { label: "At gate", dot: "#FF5B14", rank: 2 },
    delayed: { label: "Overdue", dot: "#C98A00", rank: 1 },
    issue: { label: "Issue detected", dot: "#B42121", rank: 0 },
    idle: { label: "Idle", dot: "#9AA0A8", rank: 5 },
  };
  const pill = (st: FleetStatus, extra = "", title = "") => `<span class="fg-pill st-${st} ${extra}"${title ? ` title="${esc(title)}"` : ""}>${STATUS[st].label}</span>`;
  const assetKey = (v: FleetVehicleView) => (v.type && v.color ? `${v.type}-${v.color}` : null);

  // Photos uploaded by the client are private media; they are hydrated after
  // render through the same signed-URL route the rest of the app uses.
  const mediaCache = new Map<string, Promise<string | null>>();
  function mediaUrl(id: string) {
    if (!mediaCache.has(id)) {
      mediaCache.set(
        id,
        fetch(`/api/media/${encodeURIComponent(id)}`)
          .then((r) => (r.ok ? r.json() : null))
          .then((j: { url?: string } | null) => j?.url ?? null)
          .catch(() => null),
      );
    }
    return mediaCache.get(id)!;
  }
  function hydrateMedia() {
    if (!D.can.viewMedia) return;
    root.querySelectorAll<HTMLImageElement>("img[data-media-id]").forEach((img) => {
      const id = img.dataset.mediaId!;
      img.removeAttribute("data-media-id");
      void mediaUrl(id).then((url) => {
        if (url) img.src = url;
      });
    });
  }

  const vimg = (v: FleetVehicleView, size: "thumb" | "hero", cls = "") => {
    const key = assetKey(v);
    const alt = `${esc(v.model)}, ${esc((T(v)?.label ?? "vehicle").toLowerCase())}`;
    const media = v.imageMediaId && D.can.viewMedia ? ` data-media-id="${esc(v.imageMediaId)}"` : "";
    if (!key) {
      return `<div class="fg-vimg ${cls} fg-vimg-none" role="img" aria-label="${alt}: body type not set"><span>${I("truck", size === "thumb" ? 18 : 40)}<small>Body type not set</small></span></div>`;
    }
    return `<img class="fg-vimg ${cls}" src="${ASSET_BASE}/vehicles/${size === "thumb" ? "thumbs/" : ""}${key}.webp"${media} alt="${alt}" loading="${size === "thumb" ? "lazy" : "eager"}" decoding="async">`;
  };
  const photo = (d: FleetDriverView | null, cls = "", clickable = false) => {
    if (!d) return `<img class="fg-photo ${cls}" src="${ASSET_BASE}/drivers/unassigned.svg" alt="No driver assigned">`;
    const inner = d.photoMediaId && D.can.viewMedia
      ? `<img class="fg-photo ${cls}" src="${ASSET_BASE}/drivers/unassigned.svg" data-media-id="${esc(d.photoMediaId)}" alt="Photo of ${esc(d.name)}">`
      : `<span class="fg-photo fg-photo-initials ${cls}" role="img" aria-label="${esc(d.name)} (no photo uploaded)">${esc(d.initials)}</span>`;
    return clickable ? `<button class="fg-photo-btn" data-action="open-driver" data-id="${d.id}" aria-label="Open driver profile: ${esc(d.name)}">${inner}</button>` : inner;
  };
  const stateIcon = (s: string) => (s === "ok" ? "check" : "alert");
  const linkBtn = (href: string, label: string, ico: string, primary = false) =>
    `<a class="fg-btn${primary ? " primary" : ""}" href="${esc(href)}" data-nav="${esc(href)}">${I(ico, 16)}${label}</a>`;

  function capacityText(v: FleetVehicleView) {
    if (v.cap == null) return "—";
    const g = G(v);
    return g === "heavy" ? `${nf(v.cap, 1)} t` : `${nf(v.cap * 1000)} kg`;
  }

  function toast(msg: string, icn = "info") {
    S.toast = { msg, icon: icn, id: Date.now() };
    renderToast();
    const id = S.toast.id;
    window.setTimeout(() => {
      if (S.toast && S.toast.id === id) {
        S.toast = null;
        renderToast();
      }
    }, 3200);
  }
  function renderToast() {
    let el = document.getElementById("fg-toast");
    if (!S.toast) {
      el?.remove();
      return;
    }
    if (!el) {
      el = document.createElement("div");
      el.id = "fg-toast";
      el.className = "fg-toast fg-root";
      el.setAttribute("role", "status");
      document.body.appendChild(el);
    }
    el.innerHTML = `${I(S.toast.icon, 18)}<span>${esc(S.toast.msg)}</span>`;
  }

  function matches(v: FleetVehicleView, q: string) {
    const d = drv(v);
    return [v.code, v.reg, v.model, d?.name ?? "", v.cargo, v.from, v.to, v.seal, STATUS[v.status].label, T(v)?.label ?? "", T(v)?.short ?? "", v.movement?.ref ?? ""].join(" ").toLowerCase().includes(q);
  }

  const demoTag = () => (D.tenant.demo ? ` <span class="fg-demo-tag" title="This tenant is a clearly labelled demonstration workspace with fictional data">Demonstration tenant</span>` : "");

  /* ---------------- dashboard ---------------- */
  function perfAverage() {
    const vals = perf.onTime.filter((x): x is number => x != null);
    return vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null;
  }

  function kpis() {
    // `note` is muted context text; `alert` is the prototype's red delta pill, kept for warnings only.
    const k = (ico: string, label: string, val: string | number, of: string, note: string, accent = false, alert = "") => `
      <div class="fg-kpi">
        <span class="fg-kpi-ico ${accent ? "accent" : ""}">${I(ico, 20)}</span>
        <div style="min-width:0">
          <div class="fg-kpi-label">${label}</div>
          <div class="fg-kpi-val"><strong class="num">${val}</strong>${of ? `<span class="of">${of}</span>` : ""}${note ? `<span class="of">${note}</span>` : ""}${alert ? `<span class="fg-delta neutral">${alert}</span>` : ""}</div>
        </div>
      </div>`;
    const onTime = perfAverage();
    return `<section class="fg-kpis" aria-label="Key figures">
      ${k("truck", "Active vehicles", D.kpis.active, `/ ${D.kpis.total}`, "", true)}
      ${k("gate", "At gates now", D.kpis.atGate, "", "")}
      ${k("shield", "Compliance score", D.kpis.compliance + "%", "", "fleet average")}
      ${k("alert", "Open exceptions", D.alertsOpen, "", "", false, D.alertsCritical ? `${D.alertsCritical} high or critical` : "")}
      ${k("clock", "On-time returns", onTime == null ? "—" : onTime + "%", "", onTime == null ? "no measured trips" : "last 7 days")}
    </section>`;
  }

  function stageChips(v: FleetVehicleView) {
    const get = (key: string) => v.checks.find((c) => c.key === key);
    const cls = (c?: FleetCheck) => (!c ? "" : c.state === "ok" ? "ok" : c.state === "warn" ? "warn" : "bad");
    const chip = (ico: string, c: FleetCheck | undefined, text: string, small = "") => `<span class="fg-chip"><span class="ci ${cls(c)}">${I(ico, 14)}</span>${text}${small ? ` <small>${small}</small>` : ""}</span>`;
    const insp = get("inspection");
    const inspChip = chip("inspect", insp, "Inspected", esc(v.lastInspection.toLowerCase()));
    const g = G(v);
    if (g === "bus" || g === "passenger") {
      const disc = get("disc");
      return chip("shield", disc, "Licence disc", esc(disc?.value ?? "")) + (v.fuel != null ? chip("fuel", undefined, `${v.fuel}% fuel`, "recorded") : "") + inspChip;
    }
    const seal = get("seal");
    return chip("weight", undefined, v.cap != null ? `${capacityText(v)}` : "Capacity", v.cap != null ? "rated" : "not recorded") + (seal ? chip("seal", seal, esc(seal.value)) : "") + inspChip;
  }

  function hero(v: FleetVehicleView) {
    const A = (assetKey(v) && VEHICLE_RENDER_ANCHORS[assetKey(v)!]) || {};
    const spots = S.hotspots ? v.checks.filter((c) => c.anchor && A[c.anchor]) : [];
    const ty = T(v);
    const fw = A.frontWheel || [20, 80];
    const rr = A.rear || A.rearWheel || [85, 70];
    const focusT = { full: "none", front: v.type === "articulated" ? "scale(1.9)" : "scale(1.6)", rear: "scale(1.6)" }[S.focus];
    const focusO = { full: "50% 85%", front: `${Math.max(0, fw[0] - 6)}% 72%`, rear: `${Math.min(100, rr[0] + 4)}% 70%` }[S.focus];
    const live = v.speed != null;

    return `
    <section class="fg-card fg-stage-card" aria-label="Selected vehicle">
      <div class="fg-stage-top">
        <div class="fg-stage-id">
          <div>
            <div class="fg-label">Vehicle · ${esc(v.code)} · ${esc(ty?.label ?? "Body type not set")}${v.typeSource === "derived" ? " (from category)" : ""}</div>
            <div style="display:flex;align-items:center;gap:10px;margin-top:2px;flex-wrap:wrap">
              <h2>${esc(v.model)}</h2><span class="reg">${esc(v.reg)}</span>${pill(v.status, "", v.statusDetail)}
            </div>
          </div>
        </div>
        <div class="fg-stage-tools">
          ${ty ? `<div class="fg-seg fg-focus" role="group" aria-label="Focus view">
            <button data-action="focus" data-id="front" aria-pressed="${S.focus === "front"}">${ty.focus[0]}</button>
            <button data-action="focus" data-id="full" aria-pressed="${S.focus === "full"}">Full</button>
            <button data-action="focus" data-id="rear" aria-pressed="${S.focus === "rear"}">${ty.focus[1]}</button>
          </div>` : ""}
          <button class="fg-switch" role="switch" aria-checked="${S.hotspots}" data-action="toggle-hotspots"><span class="track"></span>Inspection points</button>
        </div>
      </div>
      <div class="fg-stage">
        <div class="fg-stage-grid"></div>
        <div class="fg-float fg-float-chips">${stageChips(v)}</div>
        <div class="fg-float fg-float-route">
          <div class="fg-row-between" style="margin-bottom:10px">
            <span class="fg-label" style="display:flex;align-items:center;gap:6px">${I("road", 14)}${live ? "Live trip" : "Trip"}</span>
            ${v.hasTrip ? `<span class="fg-pill nodot st-${v.status === "delayed" || v.status === "issue" ? v.status : "at_gate"}">Due back ${esc(v.eta)}</span>` : v.movement ? `<span class="fg-pill nodot st-loading">${esc(v.statusDetail)}</span>` : '<span class="fg-pill nodot st-idle">No active trip</span>'}
          </div>
          <div class="fg-route-od">
            <div style="min-width:0"><div class="city">${esc(v.from)}</div><div class="meta">${v.hasTrip ? `Departed ${esc(v.depart)}` : v.movement ? `Planned ${esc(v.depart)}` : "Parked"}</div></div>
            <span style="color:var(--fg-ink-4)">${I("arrowRight", 16)}</span>
            <div style="text-align:right;min-width:0"><div class="city">${esc(v.to)}</div><div class="meta">${v.movement ? `<a class="fg-link" href="${esc(v.movement.href)}" data-nav="${esc(v.movement.href)}">${esc(v.movement.ref)}</a>` : "—"}</div></div>
          </div>
          <div class="fg-route-bar" role="progressbar" aria-valuenow="${Math.round(v.progress * 100)}" aria-valuemin="0" aria-valuemax="100" aria-label="Share of the planned trip window elapsed"><span class="fill" style="width:${v.progress * 100}%"></span><span class="pin" style="left:${Math.max(3, v.progress * 100)}%"></span></div>
          <div class="fg-row-between fg-small"><span class="fg-muted">${v.hasTrip ? `${Math.round(v.progress * 100)}% of planned window` : "—"}</span><span>${live ? `<b class="num">${v.speed} km/h</b> <span class="fg-muted">live</span>` : `<span class="fg-muted">${esc(v.telemetry)}</span>`}</span></div>
        </div>
        <div class="fg-truck-wrap ${v.type === "articulated" ? "" : "compact"} ${S.swap ? "fg-truck-swap" : ""}" style="transform:${focusT};transform-origin:${focusO}">
          ${vimg(v, "hero", "fg-vimg-hero")}
          ${spots.map((c, i) => {
            const [x, y] = A[c.anchor!];
            const open = S.openHotspot === c.key;
            return `<button class="fg-hotspot ${c.state}" style="left:${x}%;top:${y}%" data-action="hotspot" data-id="${c.key}" aria-expanded="${open}" aria-label="${esc(c.name)}: ${esc(c.value)}">${i + 1}</button>
            ${open ? hotspotPop(c, x, y) : ""}`;
          }).join("")}
        </div>
        <div class="fg-dim">${ty ? `${esc(ty.short.toUpperCase())} · TYPICAL ${ty.typicalLength.toUpperCase()} · ${ty.typicalAxles} AXLES` : "BODY TYPE NOT SET"}${v.cap != null ? ` · RATED ${esc(capacityText(v).toUpperCase())}` : ""}</div>
      </div>
      <div class="fg-checkpoints" aria-label="Trip checkpoints">
        <div class="fg-cp-row">
          ${(v.checkpoints.length ? v.checkpoints : [{ name: "No active trip", state: "", time: "—" }]).map((c) => `<div class="fg-cp ${c.state}"><span class="dot">${c.state === "passed" ? I("check", 10, 'stroke-width="3"') : ""}</span><div class="nm">${esc(c.name)}</div><div class="tm num">${esc(c.time)}</div></div>`).join("")}
        </div>
      </div>
    </section>`;
  }

  function hotspotPop(c: FleetCheck, x: number, y: number) {
    const right = x > 55;
    const below = y < 55;
    const style = `${right ? `right:${100 - x}%;margin-right:22px` : `left:${x}%;margin-left:22px`};${below ? `top:${y}%;margin-top:-14px` : `bottom:${100 - y}%;margin-bottom:-14px`}`;
    return `<div class="fg-hotspot-pop" style="${style}" role="dialog" aria-label="${esc(c.name)}">
      <div class="fg-row-between"><span class="fg-label">${esc(c.module)}</span>
        <button class="fg-btn ghost sm" style="width:28px;padding:0;justify-content:center;height:28px" data-action="hotspot" data-id="${c.key}" aria-label="Close">${I("x", 14)}</button></div>
      <div style="display:flex;gap:10px;align-items:center;margin-top:4px">
        <span class="fg-checklist" style="display:block"><span class="ci ${c.state}" style="display:grid">${I(stateIcon(c.state), 15)}</span></span>
        <div><div style="font-weight:700">${esc(c.name)}</div><div class="fg-small">${esc(c.value)}</div></div>
      </div>
      <div class="fg-small fg-muted" style="margin-top:8px">${esc(c.note)}</div>
      ${c.href ? `<a class="fg-link fg-small" style="display:inline-block;margin-top:8px" href="${esc(c.href)}" data-nav="${esc(c.href)}">Open record</a>` : ""}
    </div>`;
  }

  function rail() {
    return `<div class="fg-rail" role="group" aria-label="Choose a vehicle">
      ${D.vehicles.map((v) => `<button class="fg-rail-item" data-action="select-vehicle" data-id="${v.id}" aria-pressed="${S.selectedId === v.id}">
        <span class="fg-rail-thumb">${vimg(v, "thumb")}</span>
        <span><div class="t">${esc(v.code)} <span class="fg-muted" style="font-weight:500">· ${esc(typeShort(v))}</span></div>
        <div class="s"><i style="background:${STATUS[v.status].dot}"></i>${STATUS[v.status].label} · ${esc(v.reg)}</div></span>
      </button>`).join("")}
    </div>`;
  }

  function driverCard(v: FleetVehicleView) {
    const d = drv(v);
    if (!d) {
      return `<section class="fg-card" aria-label="Driver">
      <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("user", 16)}</span>Driver</h3><span class="fg-pill nodot st-unassigned">Unassigned</span></div>
      <div class="fg-driver">${photo(null, "lg")}<div><div class="nm">${D.can.viewDrivers ? "No driver assigned" : "Driver details need driver access"}</div><div class="fg-small fg-muted">${esc(v.reg)} · ${esc(typeShort(v))}</div></div></div>
      ${D.can.viewDrivers ? `<a class="fg-btn primary" style="margin-top:16px;width:100%;justify-content:center" href="/admin/assignments" data-nav="/admin/assignments">${I("plus", 16)}Assign driver</a>` : ""}
    </section>`;
    }
    const licenceState = d.licenceState === "ok" ? "" : d.licenceState === "warn" ? "warn" : "bad";
    return `<section class="fg-card" aria-label="Driver">
      <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("user", 16)}</span>${v.hasTrip ? "Driver on trip" : "Assigned driver"}</h3><span class="fg-small fg-muted">${esc(d.employeeNo)}</span></div>
      <div class="fg-driver">
        ${photo(d, "lg", true)}
        <div style="min-width:0"><button class="fg-name-btn" data-action="open-driver" data-id="${d.id}">${esc(d.name)}</button><div class="fg-small fg-muted">${esc(d.licence)}</div></div>
        <div class="fg-driver-actions">
          ${d.phone ? `<a class="fg-icon-btn" href="tel:${esc(d.phone.replace(/\s+/g, ""))}" aria-label="Call ${esc(d.name)}">${I("phone", 17)}</a>` : ""}
        </div>
      </div>
      <div style="margin-top:16px">
        <div class="fg-row-between fg-small" style="margin-bottom:6px"><span class="fg-muted">Licence valid to</span><span><b>${esc(d.licenceExpiry)}</b></span></div>
        <div class="fg-meter ${licenceState}"><span style="width:${d.licenceState === "fail" ? 100 : d.licenceState === "warn" ? 85 : 100}%"></span></div>
      </div>
      <div class="fg-kv">
        <div><span class="fg-label">Speed</span><strong class="num">${v.speed != null ? `${v.speed} km/h` : "—"}</strong></div>
        <div><span class="fg-label">Fuel</span><strong class="num">${v.fuel != null ? `${v.fuel}%` : "—"}</strong></div>
        <div><span class="fg-label">Trips (30 d)</span><strong class="num">${d.tripsMonth}</strong></div>
      </div>
      ${v.speed == null ? `<p class="fg-small fg-muted" style="margin:10px 0 0">${esc(v.telemetry)}. Speed shows only from a live tracker.</p>` : ""}
    </section>`;
  }

  // Side card. The prototype showed axle loads (heavy) and tyre pressures
  // (light); neither is captured without a weighbridge or TPMS integration,
  // so this card keeps the design but reports what *is* recorded.
  function loadCard(v: FleetVehicleView) {
    const docs = v.checks.filter((c) => ["disc", "roadworthy", "insurance", "service"].includes(c.key));
    const bad = docs.some((c) => c.state === "fail");
    const warn = docs.some((c) => c.state === "warn");
    const heavy = G(v) === "heavy";
    return `<section class="fg-card" aria-label="Load and documents">
      <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I(heavy ? "weight" : "shield", 16)}</span>${heavy ? "Load & roadworthiness" : "Roadworthiness"}</h3>
        <span class="fg-pill ${bad ? "st-issue" : warn ? "st-delayed" : "st-on_route"}">${bad ? "Action needed" : warn ? "Check documents" : "Roadworthy"}</span></div>
      <div class="fg-axle-total" style="margin-bottom:10px"><strong class="num">${esc(capacityText(v))}</strong><span class="fg-muted fg-small">${v.cap != null ? "rated payload" : "rated payload not recorded"} · cargo: ${esc(v.cargo)}</span></div>
      <ul class="fg-checklist">${docs.map((c) => `<li><span class="ci ${c.state}">${I(stateIcon(c.state), 14)}</span><div style="min-width:0"><div style="font-weight:600">${esc(c.name)}</div><div class="fg-small fg-muted">${esc(c.note)}</div></div><span class="rs">${esc(c.value)}</span></li>`).join("")}</ul>
      <p class="fg-small fg-muted" style="margin:10px 0 0">${heavy ? "Axle loads need a weighbridge integration" : "Tyre pressures need a TPMS integration"}; not captured yet.</p>
    </section>`;
  }

  function alertsCard() {
    return `<section class="fg-card" aria-label="Exceptions">
      <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("alert", 16)}</span>Governance exceptions</h3><span class="fg-pill nodot ${D.alertsOpen ? "st-issue" : "st-on_route"}">${D.alertsOpen} open</span></div>
      <div class="fg-alerts">
        ${D.alerts.length ? D.alerts.map((a) => `<div class="fg-alert ${a.level}">
            <span class="ai">${I(a.level === "info" ? "info" : "alert", 18)}</span>
            <div style="min-width:0"><div class="tt">${esc(a.title)}</div><div class="dd">${esc(a.detail)}</div>
              <div class="mm"><span class="fg-tag">${esc(a.module)}</span><span>${esc(a.time)}</span>${a.vehicle ? `<button class="fg-link" data-action="select-vehicle" data-id="${a.vehicle}">${esc(a.vehicleCode)}</button>` : `<span>${esc(a.vehicleCode)}</span>`}</div></div>
            <a class="fg-btn sm" href="${esc(a.href)}" data-nav="${esc(a.href)}">Review</a>
          </div>`).join("") : `<div class="fg-alert info"><span class="ai">${I("check", 18)}</span><div><div class="tt">No open exceptions</div><div class="dd">Exceptions raised at the gate or by reconciliation appear here.</div></div></div>`}
      </div>
    </section>`;
  }

  function perfCard() {
    const p = perf;
    const avg = perfAverage();
    const trips = p.trips.reduce((a, b) => a + b, 0);
    const W = 520, H = 220, padL = 30, padB = 26, padT = 10;
    const cw = (W - padL) / p.labels.length;
    const bw = Math.min(34, cw * 0.46);
    const y = (val: number) => padT + (H - padB - padT) * (1 - val / 100);
    const measured = p.onTime.filter((x): x is number => x != null);
    const best = measured.length ? Math.max(...measured) : null;
    const step = Math.ceil(p.labels.length / 10);
    const bars = p.onTime.map((val, i) => {
      const x = padL + cw * i + (cw - bw) / 2;
      const base = H - padB;
      const label = i % step === 0 ? `<text class="ax" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(p.labels[i])}</text>` : "";
      if (val == null) return `<g data-tip="${i}"><rect class="hit" x="${padL + cw * i}" y="${padT}" width="${cw}" height="${H - padB - padT}"/>${label}</g>`;
      const top = y(val);
      return `<g data-tip="${i}"><rect class="hit" x="${padL + cw * i}" y="${padT}" width="${cw}" height="${H - padB - padT}"/>
        <path class="bar ${val === best ? "hi" : ""}" d="M${x},${base} L${x},${top + 4} Q${x},${top} ${x + 4},${top} L${x + bw - 4},${top} Q${x + bw},${top} ${x + bw},${top + 4} L${x + bw},${base} Z"/>${label}</g>`;
    }).join("");
    const grid = [0, 50, 100].map((g) => `<line class="grid" x1="${padL}" x2="${W}" y1="${y(g)}" y2="${y(g)}"/><text class="ax" x="${padL - 6}" y="${y(g) + 4}" text-anchor="end">${g}</text>`).join("");
    const ranges = { "7d": "Last 7 days", "30d": "Last 30 days", "90d": "Last 90 days" } as const;
    const late = p.onTime.reduce((a: number, val, i) => a + (val == null ? 0 : Math.round((p.trips[i] * (100 - val)) / 100)), 0);
    const bestIndex = best == null ? -1 : p.onTime.indexOf(best);
    return `<section class="fg-card" aria-label="On-time returns">
      <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("clock", 16)}</span>On-time returns</h3>
        <div class="fg-menu-wrap"><button class="fg-btn sm" data-action="menu" data-id="perf" aria-expanded="${S.menu === "perf"}">${I("calendar", 14)}${ranges[S.perfRange]}${I("chevDown", 14)}</button>
        ${S.menu === "perf" ? `<div class="fg-menu" role="menu" style="min-width:170px">${(Object.keys(ranges) as Array<keyof typeof ranges>).map((r) => `<button class="fg-menu-item" role="menuitemradio" aria-checked="${S.perfRange === r}" data-action="perf" data-id="${r}">${ranges[r]}</button>`).join("")}</div>` : ""}</div></div>
      <div class="fg-hero-num"><strong class="num">${avg == null ? "—" : `${avg}%`}</strong><span class="fg-small fg-muted">${p.measured ? `average · ${nf(trips)} completed trips · target 95%` : "no completed trips with an expected return in this range"}</span></div>
      <div class="fg-chart" id="perf-chart">
        <svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="On-time return percentage, ${ranges[S.perfRange]}">
          ${grid}
          <line class="target" x1="${padL}" x2="${W}" y1="${y(95)}" y2="${y(95)}"/>
          <text class="ax" x="${W}" y="${y(95) - 6}" text-anchor="end" style="fill:var(--fg-ink);font-weight:600">Target 95%</text>
          ${bars}
        </svg>
        <div class="fg-tip" id="perf-tip" hidden></div>
      </div>
      <div class="fg-kv">
        <div><span class="fg-label">Trips</span><strong class="num">${nf(trips)}</strong></div>
        <div><span class="fg-label">Late</span><strong class="num">${nf(late)}</strong></div>
        <div><span class="fg-label">Best</span><strong class="num">${bestIndex >= 0 ? `${esc(p.labels[bestIndex])} · ${best}%` : "—"}</strong></div>
      </div>
    </section>`;
  }

  function gateCard() {
    return `<section class="fg-card" aria-label="Gate activity">
      <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("gate", 16)}</span>Gate activity</h3>
        ${D.can.viewGate ? `<a class="fg-link fg-small" href="/gate/events" data-nav="/gate/events">Open Gate Security</a>` : ""}</div>
      <ul class="fg-feed">
        ${D.gateEvents.length ? D.gateEvents.map((g) => {
          const v = veh(g.vehicle);
          return `<li><span class="tm num">${esc(g.time)}</span><span class="ln"><i class="${g.type}"></i></span>
          <div style="min-width:0"><div class="tx">${g.type === "in" ? "Gate in" : "Gate out"} · ${v ? `<button class="fg-link" data-action="select-vehicle" data-id="${g.vehicle}">${esc(g.code)}</button>` : esc(g.code)} <span class="fg-muted" style="font-weight:500">${esc(v ? typeShort(v) : g.reg)}</span></div>
          <div class="sx">${esc(g.gate)} · ${D.can.viewGate ? `<a class="fg-link" href="${esc(g.href)}" data-nav="${esc(g.href)}">${esc(g.result)}</a>` : esc(g.result)}</div></div></li>`;
        }).join("") : `<li><span class="tm">—</span><span class="ln"><i></i></span><div><div class="tx">No gate activity yet</div><div class="sx">Gate check-ins appear here as they happen.</div></div></li>`}
      </ul>
    </section>`;
  }

  function dashboard() {
    const v = veh(S.selectedId);
    const now = new Date();
    const hr = now.getHours();
    const greet = hr < 12 ? "Good morning" : hr < 17 ? "Good afternoon" : "Good evening";
    const head = `
      <div class="fg-page-head">
        <div>
          <div class="fg-eyebrow">${greet}, ${esc(D.user.name.split(" ")[0])}</div>
          <h1 class="fg-h1">Fleet Overview${demoTag()}</h1>
          <p class="fg-sub">${now.toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long" })} · ${esc(D.tenant.name)} · ${D.vehicles.length} vehicles under governance</p>
        </div>
        <div class="fg-actions">
          ${linkBtn("/dashboard/operations", "Operations summary", "layers")}
          ${D.can.exportReports ? linkBtn("/analytics", "Reports", "download") : ""}
          ${D.can.createMovement ? linkBtn("/dispatch", "New trip", "plus", true) : ""}
        </div>
      </div>`;
    if (!v) {
      return `${head}${kpis()}<div class="fg-empty"><div style="font-weight:700;font-size:16px">No vehicles yet</div><p class="fg-muted">Add vehicles to see them under governance here.</p>${D.can.createVehicle ? linkBtn("/admin/vehicles/register", "Add vehicle", "plus", true) : ""}</div>`;
    }
    return `${head}
      ${kpis()}
      ${scenarioStrip()}
      ${rail()}
      <div class="fg-dash-main">
        ${hero(v)}
        <div class="fg-dash-side">${driverCard(v)}${loadCard(v)}</div>
      </div>
      <div class="fg-dash-bottom">${alertsCard()}${perfCard()}${gateCard()}</div>
      ${performanceSection()}
      ${fuelSection()}`;
  }

  /* ---------------- fuel overview (estimated / simulated, demo tenant) ---------------- */
  function fuelSection() {
    const F = opts.fuel;
    if (!F) return "";
    const cost = F.includesCost;
    const zar = (n: number | null | undefined, d = 0) => (n == null ? "—" : `R ${nf(n, d)}`);
    const l100 = (n: number | null) => (n == null ? "—" : nf(n, 1));
    const ESTIMATED = `<span class="fg-demo-tag" title="Calculated from recorded gate fuel readings and fictional prices — not actual spending">Estimated / Simulated</span>`;
    const vrow = (r: FleetFuelVehicle) => `<li><button class="fg-link" data-action="select-vehicle" data-id="${r.id}">${esc(r.code)}</button> <span class="fg-muted">${esc(r.model)}</span><span class="rs">${nf(r.litres30)} L · ${l100(r.estimatedLper100)} vs ${l100(r.expectedLper100)} L/100 km${cost ? ` · ${zar(r.costZar30)}` : ""}</span></li>`;
    return `<section id="fuel" class="fg-perf" aria-label="Fuel overview, estimated and simulated">
      <div class="fg-row-between fg-perf-head"><div><h2 class="fg-perf-title">Fuel overview ${ESTIMATED}</h2>
        <p class="fg-sub">Last 30 days: ${nf(F.last30.litres)} L estimated over ${nf(F.last30.km)} km${cost ? ` · ${zar(F.last30.costZar)} estimated spend · ${zar(F.last30.costPerKm, 2)} per km` : ""} · not actual fuel purchases</p></div></div>
      <div class="fg-perf-grid">
        <section class="fg-card" aria-label="Estimated fuel per month">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("fuel", 16)}</span>Estimated fuel per month</h3><span class="fg-small fg-muted">estimated${cost ? " · simulated prices" : ""}</span></div>
          <div class="fg-mini-wrap"><table class="fg-mini-table"><thead><tr><th>Month</th><th>Litres</th><th>Km</th>${cost ? "<th>Est. spend</th><th>Per km</th>" : ""}</tr></thead><tbody>
            ${F.months.slice().reverse().map((m) => !m.litres && !m.km ? `<tr><td>${esc(m.label)}</td><td colspan="${cost ? 4 : 2}" class="fg-muted">No completed trips this month yet</td></tr>` : `<tr><td>${esc(m.label)}</td><td class="num">${nf(m.litres)}</td><td class="num">${nf(m.km)}</td>${cost ? `<td class="num">${zar(m.costZar)}</td><td class="num">${zar(m.costPerKm, 2)}</td>` : ""}</tr>`).join("")}
          </tbody></table></div>
          <p class="fg-small fg-muted">${esc(F.definitions.litres)}${cost ? ` ${esc(F.definitions.cost ?? "")}` : ""}</p>
        </section>
        <section class="fg-card" aria-label="Expected and estimated consumption by vehicle group">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("layers", 16)}</span>Consumption by vehicle group</h3><span class="fg-small fg-muted">last 30 days</span></div>
          <div class="fg-mini-wrap"><table class="fg-mini-table"><thead><tr><th>Group</th><th>Vehicles</th><th>Expected L/100 km</th><th>Estimated L/100 km</th>${cost ? "<th>Est. per km</th>" : ""}</tr></thead><tbody>
            ${F.groups.map((g) => `<tr><td>${esc(g.label)}</td><td class="num">${g.vehicles}</td><td class="num">${l100(g.expectedLper100)}</td><td class="num">${l100(g.estimatedLper100)}</td>${cost ? `<td class="num">${zar(g.costPerKm, 2)}</td>` : ""}</tr>`).join("")}
          </tbody></table></div>
          <p class="fg-small fg-muted">${esc(F.definitions.expected)}</p>
          ${F.examples.length ? `<div class="fg-attn"><div class="fg-attn-h">${I("pin", 14)}Demonstration examples · last 30 days</div><ul>${F.examples.map((r) => `<li><span class="fg-muted">${esc(r.label)}</span> <button class="fg-link" data-action="select-vehicle" data-id="${r.id}">${esc(r.code)}</button><span class="rs">${nf(r.km30)} km · ${nf(r.litres30)} L · ${l100(r.estimatedLper100)} L/100 km${cost ? ` · ${zar(r.costZar30)}` : ""}</span></li>`).join("")}</ul></div>` : ""}
        </section>
        <section class="fg-card" aria-label="Highest estimated fuel use">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("road", 16)}</span>Highest estimated fuel use</h3><span class="fg-small fg-muted">last 30 days</span></div>
          <div class="fg-attn"><ul>${F.topConsumers.map(vrow).join("")}</ul></div>
        </section>
        <section class="fg-card" aria-label="Unusual consumption">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("alert", 16)}</span>Unusual consumption</h3></div>
          <div class="fg-attn"><div class="fg-attn-h">${I("fuel", 14)}More than 15% above expected<span class="ct num">${F.flagged.length}</span></div>
            ${F.flagged.length ? `<ul>${F.flagged.map((r) => `<li><button class="fg-link" data-action="select-vehicle" data-id="${r.id}">${esc(r.code)}</button> <span class="fg-muted">${esc(r.model)}</span><span class="rs">+${r.variancePct}% · ${l100(r.estimatedLper100)} vs ${l100(r.expectedLper100)} L/100 km</span></li>`).join("")}</ul>` : `<p class="fg-small fg-muted">No vehicle is more than 15% above its expected consumption.</p>`}</div>
          ${F.flagged.some((r) => r.simulatedScenario) ? `<p class="fg-small fg-muted">${esc(F.scenario.note)}</p>` : ""}
          ${cost && F.prices ? `<div class="fg-attn"><div class="fg-attn-h">${I("fuel", 14)}Simulated fuel prices (fictional, R/litre)</div><ul>${F.prices.map((p) => `<li>${esc(p.label)}<span class="rs">diesel R ${nf(p.diesel, 2)} · petrol R ${nf(p.petrol, 2)}</span></li>`).join("")}</ul></div>` : ""}
        </section>
      </div>
    </section>`;
  }

  /* ---------------- twelve-month performance (integration) ---------------- */
  function scenarioStrip() {
    const T = opts.trends;
    if (!D.tenant.demo || !T || !T.scenarios.length) return "";
    const href = (vid: string) => `/admin/fleet-map?vehicle=${encodeURIComponent(vid)}`;
    const desc: Record<string, string> = { "Scenario A": "Durban → Johannesburg truck", "Scenario B": "Sales rep client day", "Scenario C": "Service team call-out" };
    return `<section class="fg-card fg-scenarios" aria-label="Demonstration scenarios">
      <span class="fg-label">Demonstration scenarios (simulated)</span>
      ${T.scenarios.map((s) => `<a class="fg-btn sm" href="${href(s.vehicleId)}" data-nav="${href(s.vehicleId)}">${I("pin", 14)}${esc(s.label)} · ${esc(desc[s.label] ?? s.destination ?? "")}</a>`).join("")}
      <a class="fg-btn sm" href="#performance">${I("layers", 14)}Scenario D · Manager fleet review</a>
    </section>`;
  }

  function performanceSection() {
    const T = opts.trends;
    if (!T) return "";
    const W = 520, H = 200, padL = 40, padB = 26, padT = 10;
    const maxKm = Math.max(1, ...T.months.map((m) => m.km));
    const scale = Math.pow(10, Math.floor(Math.log10(maxKm)));
    const top = Math.ceil(maxKm / scale) * scale;
    const cw = (W - padL) / T.months.length;
    const bw = Math.min(26, cw * 0.55);
    const y = (v: number) => padT + (H - padB - padT) * (1 - v / top);
    const bars = T.months.map((m, i) => {
      const x = padL + cw * i + (cw - bw) / 2, base = H - padB, t = y(m.km);
      return `<g data-ktip="${i}"><rect class="hit" x="${padL + cw * i}" y="${padT}" width="${cw}" height="${H - padB - padT}"/>
        ${m.km ? `<path class="bar ${i === T.months.length - 1 ? "hi" : ""}" d="M${x},${base} L${x},${t + 3} Q${x},${t} ${x + 3},${t} L${x + bw - 3},${t} Q${x + bw},${t} ${x + bw},${t + 3} L${x + bw},${base} Z"/>` : ""}
        <text class="ax" x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${esc(m.label.split(" ")[0])}</text></g>`;
    }).join("");
    const grid = [0, top / 2, top].map((g) => `<line class="grid" x1="${padL}" x2="${W}" y1="${y(g)}" y2="${y(g)}"/><text class="ax" x="${padL - 6}" y="${y(g) + 4}" text-anchor="end">${g >= 1000 ? `${nf(g / 1000)}k` : nf(g)}</text>`).join("");
    const maxDown = Math.max(1, ...T.months.map((m) => m.downtimeDays));
    const list = (title: string, ico: string, rows: string[], empty: string) => `<div class="fg-attn"><div class="fg-attn-h">${I(ico, 14)}${title}<span class="ct num">${rows.length}</span></div>${rows.length ? `<ul>${rows.slice(0, 5).join("")}${rows.length > 5 ? `<li class="fg-muted">+ ${rows.length - 5} more</li>` : ""}</ul>` : `<p class="fg-small fg-muted">${empty}</p>`}</div>`;
    const vlink = (r: { id: string; code: string; model: string }, extra: string) => `<li><button class="fg-link" data-action="select-vehicle" data-id="${r.id}">${esc(r.code)}</button> <span class="fg-muted">${esc(r.model)}</span><span class="rs">${extra}</span></li>`;
    const day = (iso: string) => esc(new Date(iso).toLocaleDateString("en-ZA", { day: "numeric", month: "short" }));
    return `<section id="performance" class="fg-perf" aria-label="Twelve-month performance">
      <div class="fg-row-between fg-perf-head"><div><h2 class="fg-perf-title">Twelve-month performance</h2><p class="fg-sub">${nf(T.totals.trips)} completed trips · ${nf(T.totals.km)} km · ${T.totals.avgUtilisation}% average utilisation · ${nf(T.totals.downtimeDays, 1)} workshop days · ${nf(T.totals.exceptions)} exceptions${D.tenant.demo ? " · simulated history" : ""}</p></div>
        <a class="fg-btn" href="/api/fleet-governance/trends?format=csv">${I("download", 16)}Monthly report (CSV)</a></div>
      <div class="fg-perf-grid">
        <section class="fg-card" aria-label="Kilometres per month">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("road", 16)}</span>Kilometres per month</h3><span class="fg-small fg-muted">gate odometer</span></div>
          <div class="fg-chart" id="km-chart"><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Kilometres per month, last 12 months">${grid}${bars}</svg><div class="fg-tip" id="km-tip" hidden></div></div>
          <p class="fg-small fg-muted">${esc(T.definitions.km)}</p>
        </section>
        <section class="fg-card" aria-label="Utilisation and downtime">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("gauge", 16)}</span>Utilisation &amp; downtime</h3></div>
          <div class="fg-mini-wrap"><table class="fg-mini-table"><thead><tr><th>Month</th><th>Trips</th><th>Utilisation</th><th>Workshop days</th></tr></thead><tbody>
            ${T.months.slice().reverse().map((m) => `<tr><td>${esc(m.label)}</td><td class="num">${nf(m.trips)}</td><td><div class="fg-meter sm"><span style="width:${Math.min(100, m.utilisation)}%"></span></div><span class="num">${m.utilisation}%</span></td><td><div class="fg-meter sm warn"><span style="width:${(m.downtimeDays / maxDown) * 100}%"></span></div><span class="num">${nf(m.downtimeDays, 1)}</span></td></tr>`).join("")}
          </tbody></table></div>
          <p class="fg-small fg-muted">${esc(T.definitions.utilisation)}</p>
        </section>
        <section class="fg-card" aria-label="Fleet mix">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("layers", 16)}</span>Fleet mix</h3><span class="fg-small fg-muted">last 30 days</span></div>
          <ul class="fg-mix">${T.mix.map((r) => { const sample = D.vehicles.find((v) => v.type === r.type); return `<li><span class="fg-rail-thumb">${sample ? vimg(sample, "thumb") : ""}</span><span style="flex:1;min-width:0"><b>${esc(r.label)}</b><span class="fg-small fg-muted" style="display:block">${r.vehicles} vehicle${r.vehicles === 1 ? "" : "s"} · ${nf(r.trips30)} trips</span></span><span class="num" style="font-weight:600">${nf(r.km30)} km</span></li>`; }).join("")}</ul>
        </section>
        <section class="fg-card" aria-label="Fleet review">
          <div class="fg-card-head"><h3 class="fg-card-title"><span class="ico">${I("alert", 16)}</span>Fleet review</h3></div>
          ${list("Maintenance due", "settings", T.maintenanceDue.map((r) => vlink(r, esc(r.reason))), "Nothing due in the next 14 days.")}
          ${list("Overdue inspections", "inspect", T.overdueInspections.map((r) => vlink(r, r.lastInspection ? `last ${day(r.lastInspection)}` : "never")), "Every vehicle inspected in the last 14 days.")}
          ${list("Documents expiring", "shield", T.expiring.map((r) => vlink(r, `${esc(r.document)} ${r.expired ? "expired" : "to"} ${day(r.expiry)}`)), "No document expiries in the warning window.")}
          ${list("Highest utilisation (30 days)", "road", T.highUtilisation.map((r) => vlink(r, `${nf(r.km)} km · ${r.days} days`)), "No completed trips in the last 30 days.")}
        </section>
      </div>
    </section>`;
  }


  /* ---------------- vehicles ---------------- */
  const FILTERS: Array<[string, string]> = [["all", "All"], ["on_route", "On route"], ["loading", "Preparing"], ["at_gate", "At gate"], ["delayed", "Overdue"], ["issue", "Issue detected"], ["idle", "Idle"]];
  const SORTS: Record<string, string> = { status: "Needs attention first", compliance: "Compliance: lowest first", eta: "Due back: soonest first", reg: "Registration A–Z", type: "Vehicle type" };
  const toMin = (t: string) => {
    const m = /^(\d{2}):(\d{2})$/.exec(t || "");
    return m ? +m[1] * 60 + +m[2] : null;
  };

  function baseList(ignore?: "type" | "status") {
    const q = S.v.q.trim().toLowerCase();
    return D.vehicles.filter((v) => (!q || matches(v, q)) && (ignore === "type" || S.v.type === "all" || (v.type ?? "none") === S.v.type) && (ignore === "status" || S.v.filter === "all" || v.status === S.v.filter));
  }
  function filtered() {
    const by: Record<string, (a: FleetVehicleView, b: FleetVehicleView) => number> = {
      status: (a, b) => STATUS[a.status].rank - STATUS[b.status].rank || a.code.localeCompare(b.code),
      compliance: (a, b) => a.compliance - b.compliance,
      eta: (a, b) => (toMin(a.eta) ?? 9999) - (toMin(b.eta) ?? 9999),
      reg: (a, b) => a.reg.localeCompare(b.reg),
      type: (a, b) => FLEET_TYPE_ORDER.indexOf(a.type as FleetTypeKey) - FLEET_TYPE_ORDER.indexOf(b.type as FleetTypeKey) || a.code.localeCompare(b.code),
    };
    return baseList().sort(by[S.v.sort]);
  }

  function driverRow(v: FleetVehicleView) {
    const d = drv(v);
    if (!d) {
      return `<div class="fg-vcard-driver unassigned">
      ${photo(null, "sm")}
      <div style="min-width:0;flex:1"><div class="nm">Unassigned</div><div class="sub">${esc(v.reg)} · ${esc(typeShort(v))}</div></div>
      ${pill(v.status, "sm", v.statusDetail)}
    </div>`;
    }
    return `<div class="fg-vcard-driver">
      ${photo(d, "sm", true)}
      <div style="min-width:0;flex:1"><button class="fg-name-btn nm" data-action="open-driver" data-id="${d.id}">${esc(d.name)}</button><div class="sub">${esc(v.reg)} · ${esc(typeShort(v))}</div></div>
      ${pill(v.status, "sm", v.statusDetail)}
    </div>`;
  }

  function vehicleCard(v: FleetVehicleView) {
    return `<article class="fg-vcard" data-action="open-vehicle" data-id="${v.id}" data-selected="${S.v.selected === v.id}">
      <div class="fg-vcard-head">
        <div style="min-width:0"><button class="fg-vcard-title md" data-action="open-vehicle" data-id="${v.id}">${esc(v.model)}</button><div class="rg">${esc(v.code)} · ${esc(v.statusDetail)}</div></div>
        <span class="fg-type-tag">${esc(typeShort(v))}</span>
      </div>
      <div class="fg-vcard-img">${vimg(v, "thumb")}</div>
      ${driverRow(v)}
      <div class="fg-trip">
        <div class="fg-trip-od">${esc(v.from)} <span class="fg-muted">→</span> ${esc(v.to)}</div>
        <div class="fg-trip-bar"><span class="fill" style="width:${v.progress * 100}%"></span>${v.hasTrip ? `<span class="knob" style="left:${Math.max(4, v.progress * 100)}%"></span>` : ""}</div>
        <div class="fg-trip-times"><span>Dep <b class="num">${esc(v.depart)}</b></span><span>${v.hasTrip ? `${Math.round(v.progress * 100)}%` : ""}</span><span>Due <b class="num">${esc(v.eta)}</b></span></div>
      </div>
      <div class="fg-vstats">
        <div title="Rated payload">${I("weight", 14)}<span class="num">${esc(capacityText(v))}</span></div>
        <div title="Odometer">${I("road", 14)}<span class="num">${v.km != null ? `${nf(v.km / 1000, 0)}k km` : "—"}</span></div>
        <div title="Compliance score" style="${v.compliance < 80 ? "color:var(--st-bad)" : ""}">${I("shield", 14)}<span class="num">${v.compliance}%</span></div>
      </div>
    </article>`;
  }

  function vehicleTable(list: FleetVehicleView[]) {
    return `<div class="fg-table-wrap"><table class="fg-table">
      <thead><tr><th scope="col"><span class="sr-only">Image</span></th><th scope="col">Vehicle</th><th scope="col">Type</th><th scope="col">Status</th><th scope="col">Driver</th><th scope="col">Route</th><th scope="col">Progress</th><th scope="col">Due back</th><th scope="col">Payload</th><th scope="col">Compliance</th></tr></thead>
      <tbody>${list.map((v) => {
        const d = drv(v);
        return `<tr class="${S.v.selected === v.id ? "sel" : ""}" data-action="open-vehicle" data-id="${v.id}" tabindex="0">
          <td class="thumb">${vimg(v, "thumb")}</td>
          <td><div style="font-weight:600">${esc(v.model)}</div><div class="fg-small fg-muted">${esc(v.reg)} · ${esc(v.code)}</div></td>
          <td>${esc(typeShort(v))}</td>
          <td>${pill(v.status, "", v.statusDetail)}</td>
          <td><div style="display:flex;align-items:center;gap:8px">${photo(d, "xs", !!d)}${d ? `<button class="fg-name-btn" data-action="open-driver" data-id="${d.id}">${esc(d.name)}</button>` : '<span class="fg-muted">Unassigned</span>'}</div></td>
          <td>${esc(v.from)} → ${esc(v.to)}</td>
          <td style="width:120px"><div class="fg-trip-bar" style="margin:0"><span class="fill" style="width:${v.progress * 100}%"></span></div></td>
          <td class="num">${esc(v.eta)}</td>
          <td class="num">${esc(capacityText(v))}</td>
          <td class="num" style="font-weight:600;${v.compliance < 80 ? "color:var(--st-bad)" : ""}">${v.compliance}%</td>
        </tr>`;
      }).join("")}</tbody></table></div>`;
  }

  function vehicleResults() {
    const list = filtered();
    const pages = Math.max(1, Math.ceil(list.length / S.v.perPage));
    if (S.v.page > pages) S.v.page = pages;
    const start = (S.v.page - 1) * S.v.perPage;
    const pageList = list.slice(start, start + S.v.perPage);
    if (!list.length) return `<div class="fg-empty"><div style="font-weight:700;font-size:16px">No vehicles match</div><p class="fg-muted">Try a different search, vehicle type or status.</p><button class="fg-btn" data-action="clear-filters">Clear filters</button></div>`;
    return `${S.v.view === "grid" ? `<div class="fg-vgrid">${pageList.map(vehicleCard).join("")}</div>` : vehicleTable(pageList)}
      <div class="fg-pager">
        <span class="fg-small fg-muted">Showing ${start + 1}–${start + pageList.length} of ${list.length} vehicles</span>
        <nav class="fg-pages" aria-label="Pagination">
          <button data-action="page" data-id="${S.v.page - 1}" ${S.v.page === 1 ? "disabled" : ""} aria-label="Previous page">${I("chevLeft", 16)}</button>
          ${Array.from({ length: pages }, (_, i) => `<button data-action="page" data-id="${i + 1}" ${S.v.page === i + 1 ? 'aria-current="page"' : ""}>${i + 1}</button>`).join("")}
          <button data-action="page" data-id="${S.v.page + 1}" ${S.v.page === pages ? "disabled" : ""} aria-label="Next page">${I("chevRight", 16)}</button>
        </nav>
      </div>`;
  }

  function vehicleFilters() {
    const base = baseList("status");
    return FILTERS.map(([id, label]) => {
      const ct = id === "all" ? base.length : base.filter((v) => v.status === id).length;
      return `<button class="fg-filter" data-action="vfilter" data-id="${id}" aria-pressed="${S.v.filter === id}">${label}<span class="ct num">${ct}</span></button>`;
    }).join("");
  }

  function typeChips() {
    const base = baseList("type");
    const sample = (t: string) => D.vehicles.find((v) => v.type === t)!;
    const unknown = D.vehicles.some((v) => !v.type);
    return `<button class="fg-type-chip ${S.v.type === "all" ? "on" : ""}" data-action="vtype" data-id="all" aria-pressed="${S.v.type === "all"}"><span class="tc-ico">${I("layers", 18)}</span><span>All types</span><span class="ct num">${base.length}</span></button>` +
      FLEET_TYPE_ORDER.filter((t) => D.vehicles.some((v) => v.type === t)).map((t) => {
        const ct = base.filter((v) => v.type === t).length;
        return `<button class="fg-type-chip ${S.v.type === t ? "on" : ""}" data-action="vtype" data-id="${t}" aria-pressed="${S.v.type === t}" ${ct ? "" : 'data-empty="1"'}><span class="tc-img">${vimg(sample(t), "thumb")}</span><span>${esc(FLEET_TYPES[t].short)}</span><span class="ct num">${ct}</span></button>`;
      }).join("") +
      (unknown ? `<button class="fg-type-chip ${S.v.type === "none" ? "on" : ""}" data-action="vtype" data-id="none" aria-pressed="${S.v.type === "none"}"><span class="tc-ico">${I("info", 18)}</span><span>Type not set</span><span class="ct num">${base.filter((v) => !v.type).length}</span></button>` : "");
  }

  function vehicles() {
    const vs = D.vehicles;
    const c = (s: string) => vs.filter((v) => v.status === s).length;
    const pct = (n: number) => (vs.length ? Math.round((n / vs.length) * 100) : 0);
    const kb = (filter: string, ico: string, label: string, val: number, sub: string, accent = false) => `<button class="fg-kpi" data-action="vfilter" data-id="${filter}" aria-pressed="${S.v.filter === filter}">
      <span class="fg-kpi-ico ${accent ? "accent" : ""}">${I(ico, 20)}</span>
      <div style="min-width:0"><div class="fg-kpi-label">${label}</div><div class="fg-kpi-val"><strong class="num">${val}</strong><span class="of">${sub}</span></div></div></button>`;
    const unassigned = vs.filter((v) => !v.driver).length;
    return `
      <div class="fg-page-head">
        <div><h1 class="fg-h1">Vehicles${demoTag()}</h1><p class="fg-sub">Trucks, bakkies, vans, minibuses and cars: status, driver, trip and compliance in one place.</p></div>
        <div class="fg-actions">
          <button class="fg-btn" data-action="export-csv">${I("download", 16)}Export CSV</button>
          ${D.can.createVehicle ? linkBtn("/admin/vehicles/register", "Add vehicle", "plus", true) : ""}
        </div>
      </div>
      <section class="fg-kpis" aria-label="Fleet status">
        ${kb("all", "truck", "Total vehicles", vs.length, D.can.viewDrivers ? `${unassigned} unassigned` : "", true)}
        ${kb("on_route", "road", "On route", c("on_route"), `${pct(c("on_route"))}%`)}
        ${kb("loading", "cargo", "Preparing", c("loading"), `+ ${c("at_gate")} at gate`)}
        ${kb("delayed", "clock", "Overdue", c("delayed"), "need follow-up")}
        ${kb("issue", "alert", "Issues detected", c("issue"), "lockouts or exceptions")}
      </section>
      <div class="fg-typebar" id="v-types" role="group" aria-label="Vehicle type filter">${typeChips()}</div>
      <div class="fg-toolbar">
        <div class="fg-search">${I("search", 16)}<label class="sr-only" for="vsearch">Search vehicles</label>
          <input id="vsearch" type="search" placeholder="Search reg, driver, model, trip…" value="${esc(S.v.q)}" data-input="vsearch" autocomplete="off"></div>
        <div class="fg-filters" id="v-filters" role="group" aria-label="Status filter">${vehicleFilters()}</div>
        <span class="spacer"></span>
        <div class="fg-menu-wrap"><button class="fg-btn" data-action="menu" data-id="sort" aria-expanded="${S.menu === "sort"}">${I("sort", 16)}${SORTS[S.v.sort]}${I("chevDown", 14)}</button>
          ${S.menu === "sort" ? `<div class="fg-menu" role="menu">${Object.entries(SORTS).map(([k, l]) => `<button class="fg-menu-item" role="menuitemradio" aria-checked="${S.v.sort === k}" data-action="vsort" data-id="${k}">${l}</button>`).join("")}</div>` : ""}</div>
        <div class="fg-seg" role="group" aria-label="Layout">
          <button data-action="vview" data-id="grid" aria-pressed="${S.v.view === "grid"}" aria-label="Card grid">${I("grid", 16)}</button>
          <button data-action="vview" data-id="table" aria-pressed="${S.v.view === "table"}" aria-label="Table">${I("list", 16)}</button>
        </div>
      </div>
      <div id="v-results">${vehicleResults()}</div>`;
  }

  function exportCsv() {
    const rows = [["Fleet number", "Registration", "Model", "Body type", "Status", "Status detail", "Driver", "Trip", "From", "To", "Due back", "Rated payload", "Odometer km", "Compliance %"]];
    for (const v of filtered()) {
      rows.push([v.code, v.reg, v.model, T(v)?.label ?? "Not set", STATUS[v.status].label, v.statusDetail, drv(v)?.name ?? "Unassigned", v.movement?.ref ?? "", v.from, v.to, v.eta, capacityText(v), v.km != null ? String(v.km) : "", String(v.compliance)]);
    }
    const csv = rows.map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(",")).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `vehicles-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    toast(`Exported ${rows.length - 1} vehicles as CSV.`, "download");
  }

  /* ---------------- drawers ---------------- */
  function vehicleDrawer(v: FleetVehicleView) {
    const d = drv(v);
    const tabs: Array<[string, string]> = [["overview", "Overview"], ["compliance", "Compliance"], ["trip", "Trip"]];
    let body = "";
    if (S.drawerTab === "overview") {
      body = `<div class="fg-driver fg-drawer-driver" style="margin-bottom:16px">${photo(d, "", !!d)}<div style="min-width:0;flex:1"><div class="fg-label">Driver</div>${d ? `<button class="fg-name-btn nm" data-action="open-driver" data-id="${d.id}">${esc(d.name)}</button><div class="fg-small fg-muted">${esc(d.licence)}</div>` : `<div class="nm">Unassigned</div><div class="fg-small fg-muted">No driver on this vehicle</div>`}</div>
        ${d ? (d.phone ? `<div class="fg-driver-actions"><a class="fg-icon-btn" href="tel:${esc(d.phone.replace(/\s+/g, ""))}" aria-label="Call ${esc(d.name)}">${I("phone", 16)}</a></div>` : "") : D.can.viewDrivers ? `<a class="fg-btn sm" href="/admin/assignments" data-nav="/admin/assignments">Assign</a>` : ""}</div>
        <div class="fg-dl">
          <div><span class="fg-label">Vehicle type</span><strong>${esc(T(v)?.label ?? "Not set")}</strong></div>
          <div><span class="fg-label">Current use</span><strong>${esc(v.cargo)}</strong></div>
          <div><span class="fg-label">Seal / container</span><strong>${esc(v.seal)}</strong></div>
          <div><span class="fg-label">Rated payload</span><strong class="num">${esc(capacityText(v))}</strong></div>
          <div><span class="fg-label">Odometer</span><strong class="num">${v.km != null ? `${nf(v.km)} km` : "Not recorded"}</strong></div>
          <div><span class="fg-label">Next service</span><strong>${esc(v.nextService)}</strong></div>
          <div><span class="fg-label">Fuel · speed</span><strong class="num">${v.fuel != null ? `${v.fuel}%` : "—"} · ${v.speed != null ? `${v.speed} km/h` : "—"}</strong></div>
          <div><span class="fg-label">Tracker</span><strong>${esc(v.telemetry)}</strong></div>
        </div>`;
    } else if (S.drawerTab === "compliance") {
      body = `<div class="fg-row-between" style="margin-bottom:8px"><span style="font-weight:700">Compliance score</span><span class="num" style="font-weight:700;font-size:20px">${v.compliance}%</span></div>
        <div class="fg-meter ${v.compliance < 75 ? "bad" : v.compliance < 90 ? "warn" : ""}" style="margin-bottom:16px"><span style="width:${v.compliance}%"></span></div>
        <ul class="fg-checklist">${v.checks.map((c) => `<li><span class="ci ${c.state}">${I(stateIcon(c.state), 14)}</span><div style="min-width:0"><div style="font-weight:600">${c.href ? `<a class="fg-link" href="${esc(c.href)}" data-nav="${esc(c.href)}">${esc(c.name)}</a>` : esc(c.name)}</div><div class="fg-small fg-muted">${esc(c.note)}</div></div><span class="rs">${esc(c.value)}</span></li>`).join("")}</ul>
        <p class="fg-small fg-muted">Score: passed = 1, needs attention or not recorded = ½, failed = 0, averaged over the checks above.</p>`;
    } else {
      body = v.movement
        ? `<div class="fg-route-od" style="margin-bottom:6px"><div><div class="city">${esc(v.from)}</div><div class="meta">${v.hasTrip ? `Departed ${esc(v.depart)}` : `Planned ${esc(v.depart)}`}</div></div><span class="fg-muted">${I("arrowRight", 16)}</span><div style="text-align:right"><div class="city">${esc(v.to)}</div><div class="meta">Due back ${esc(v.eta)}</div></div></div>
        <div class="fg-route-bar"><span class="fill" style="width:${v.progress * 100}%"></span><span class="pin" style="left:${Math.max(3, v.progress * 100)}%"></span></div>
        <p class="fg-small fg-muted"><a class="fg-link" href="${esc(v.movement.href)}" data-nav="${esc(v.movement.href)}">${esc(v.movement.ref)}</a> · ${esc(v.statusDetail)}. Progress is the share of the planned trip window elapsed, not a GPS position.</p>
        <ul class="fg-checklist">${v.checkpoints.map((c) => `<li><span class="ci ${c.state === "passed" ? "ok" : c.state === "current" ? "warn" : ""}" style="${!c.state ? "background:var(--fg-surface-3);color:var(--fg-ink-3)" : ""}">${I(c.state === "passed" ? "check" : "pin", 14)}</span><span style="font-weight:600">${esc(c.name)}</span><span class="rs num">${esc(c.time)}</span></li>`).join("")}</ul>`
        : `<p class="fg-muted">No active trip for this vehicle.</p>${D.can.createMovement ? linkBtn("/dispatch", "Create a trip in Dispatch", "plus", true) : ""}`;
    }
    const inspection = v.checks.find((c) => c.key === "inspection");
    return `<aside class="fg-drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <div class="fg-drawer-head">
        <div style="min-width:0"><div class="fg-label">${esc(v.code)} · ${esc(v.reg)} · ${esc(typeShort(v))}</div><h2 id="drawer-title" style="margin:2px 0 6px;font-size:20px;letter-spacing:-.02em">${esc(v.model)}</h2>${pill(v.status, "", v.statusDetail)}</div>
        <button class="fg-icon-btn" data-action="close-drawer" aria-label="Close details">${I("x", 18)}</button>
      </div>
      <div class="fg-drawer-img">${vimg(v, "hero")}</div>
      <div class="fg-tabs" role="tablist">${tabs.map(([id, l]) => `<button class="fg-tab" role="tab" aria-selected="${S.drawerTab === id}" data-action="dtab" data-id="${id}">${l}</button>`).join("")}</div>
      <div class="fg-drawer-body">${body}</div>
      <div class="fg-drawer-foot">
        ${inspection?.href ? linkBtn(inspection.href, "Last inspection", "inspect") : linkBtn(v.href, "Full record", "inspect")}
        ${linkBtn(`/admin/fleet-map?vehicle=${encodeURIComponent(v.id)}`, "Fleet Map & trips", "pin")}
        <button class="fg-btn primary" data-action="select-vehicle" data-id="${v.id}">${I("dashboard", 16)}View on dashboard</button>
      </div>
    </aside>`;
  }

  function driverDrawer(d: FleetDriverView) {
    const assigned = D.vehicles.filter((v) => v.driver === d.id);
    const onDuty = assigned.some((v) => ["on_route", "delayed", "at_gate"].includes(v.status));
    return `<aside class="fg-drawer" role="dialog" aria-modal="true" aria-labelledby="drawer-title">
      <div class="fg-drawer-head">
        <div style="display:flex;gap:14px;align-items:center;min-width:0">
          ${photo(d, "xl")}
          <div style="min-width:0"><div class="fg-label">Driver · ${esc(d.employeeNo)}</div><h2 id="drawer-title" style="margin:2px 0 4px;font-size:20px;letter-spacing:-.02em">${esc(d.name)}</h2>
          <div class="fg-small fg-muted">${esc(d.depot)} · on record since ${esc(d.joined)}</div></div>
        </div>
        <button class="fg-icon-btn" data-action="close-drawer" aria-label="Close driver profile">${I("x", 18)}</button>
      </div>
      <div class="fg-drawer-body" style="padding-top:16px">
        <div class="fg-row-between" style="gap:8px;margin-bottom:16px;flex-wrap:wrap">
          ${d.status !== "ACTIVE" ? `<span class="fg-pill st-issue">${esc(d.status.charAt(0) + d.status.slice(1).toLowerCase())}</span>` : onDuty ? '<span class="fg-pill st-on_route">On a trip</span>' : '<span class="fg-pill st-idle">Not on a trip</span>'}
          <div class="fg-actions">${d.phone ? `<a class="fg-btn sm" href="tel:${esc(d.phone.replace(/\s+/g, ""))}">${I("phone", 14)}Call</a>` : ""}</div>
        </div>
        <div class="fg-kv" style="margin-top:0;margin-bottom:16px">
          <div><span class="fg-label">Trips (30 days)</span><strong class="num">${d.tripsMonth}</strong></div>
          <div><span class="fg-label">Vehicles</span><strong class="num">${assigned.length}</strong></div>
          <div><span class="fg-label">Status</span><strong>${esc(d.status.charAt(0) + d.status.slice(1).toLowerCase())}</strong></div>
        </div>
        <h3 class="fg-drawer-h">Licence & permits</h3>
        <ul class="fg-checklist" style="margin-bottom:18px">
          <li><span class="ci ${d.licenceState}">${I(stateIcon(d.licenceState), 14)}</span><div><div style="font-weight:600">Driving licence</div><div class="fg-small fg-muted">${esc(d.licence)}</div></div><span class="rs">${esc(d.licenceExpiry)}</span></li>
          ${d.prdp ? `<li><span class="ci ${d.prdpState}">${I(stateIcon(d.prdpState), 14)}</span><div><div style="font-weight:600">Professional driving permit</div><div class="fg-small fg-muted">PrDP</div></div><span class="rs">${esc(d.prdp)}</span></li>` : ""}
        </ul>
        <h3 class="fg-drawer-h">Vehicles</h3>
        <div class="fg-assigned">${assigned.length ? assigned.map((v) => `<button class="fg-assigned-item" data-action="open-vehicle" data-id="${v.id}"><span class="fg-rail-thumb">${vimg(v, "thumb")}</span><span style="min-width:0;flex:1"><div style="font-weight:600;font-size:13px">${esc(v.model)}</div><div class="fg-small fg-muted">${esc(v.reg)} · ${esc(typeShort(v))}</div></span>${pill(v.status)}</button>`).join("") : '<p class="fg-muted fg-small">No vehicles assigned.</p>'}</div>
      </div>
      <div class="fg-drawer-foot">
        ${linkBtn(d.href, "Full record", "user")}
        ${assigned[0] ? `<button class="fg-btn primary" data-action="select-vehicle" data-id="${assigned[0].id}">${I("dashboard", 16)}Show vehicle on dashboard</button>` : ""}
      </div>
    </aside>`;
  }

  function drawer() {
    if (!S.drawer) return "";
    const target = S.drawer.kind === "driver" ? D.drivers[S.drawer.id] : veh(S.drawer.id);
    if (!target) return "";
    const inner = S.drawer.kind === "driver" ? driverDrawer(target as FleetDriverView) : vehicleDrawer(target as FleetVehicleView);
    return `<div class="fg-scrim" data-action="close-drawer"></div>${inner}`;
  }

  /* ---------------- render ---------------- */
  function render() {
    const view = S.route === "vehicles" ? vehicles() : dashboard();
    root.innerHTML = `<div id="main">${view}</div>${drawer()}`;
    hydrateMedia();
    S.swap = false;
  }

  function selectVehicle(id: string) {
    if (S.route !== "dashboard") {
      opts.navigate(`/dashboard?vehicle=${encodeURIComponent(id)}`);
      return;
    }
    S.selectedId = id;
    S.openHotspot = null;
    S.focus = "full";
    S.swap = true;
    S.drawer = null;
    S.menu = null;
    render();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function renderVehicleResults() {
    const r = root.querySelector("#v-results");
    if (r) r.innerHTML = vehicleResults();
    const f = root.querySelector("#v-filters");
    if (f) f.innerHTML = vehicleFilters();
    const t = root.querySelector("#v-types");
    if (t) t.innerHTML = typeChips();
    hydrateMedia();
  }

  function openDrawer(kind: "vehicle" | "driver", id: string) {
    S.drawer = { kind, id };
    S.drawerTab = "overview";
    if (kind === "vehicle") S.v.selected = id;
    render();
    window.setTimeout(() => root.querySelector<HTMLElement>('.fg-drawer [data-action="close-drawer"]')?.focus(), 30);
  }

  /* ---------------- events (scoped to this root) ---------------- */
  async function onClick(e: MouseEvent) {
    const target = e.target as HTMLElement;
    const nav = target.closest<HTMLAnchorElement>("a[data-nav]");
    if (nav && root.contains(nav) && !e.metaKey && !e.ctrlKey && !e.shiftKey && e.button === 0) {
      e.preventDefault();
      opts.navigate(nav.dataset.nav!);
      return;
    }
    const el = target.closest<HTMLElement>("[data-action]");
    if (!el || !root.contains(el)) {
      if (S.menu && !target.closest(".fg-menu")) {
        S.menu = null;
        render();
      }
      return;
    }
    const a = el.dataset.action;
    const id = el.dataset.id ?? "";
    switch (a) {
      case "menu": S.menu = S.menu === id ? null : id; render(); break;
      case "select-vehicle": selectVehicle(id); break;
      case "toggle-hotspots": S.hotspots = !S.hotspots; S.openHotspot = null; render(); break;
      case "hotspot": S.openHotspot = S.openHotspot === id ? null : id; render(); break;
      case "focus": S.focus = id as typeof S.focus; S.openHotspot = null; render(); break;
      case "perf":
        S.perfRange = id as typeof S.perfRange;
        S.menu = null;
        try {
          perf = await opts.loadPerformance(S.perfRange);
        } catch {
          toast("Could not load performance for that range.", "alert");
        }
        render();
        break;
      case "vfilter": S.v.filter = id; S.v.page = 1; render(); break;
      case "vtype": S.v.type = id; S.v.page = 1; render(); break;
      case "vsort": S.v.sort = id; S.menu = null; S.v.page = 1; render(); break;
      case "vview": S.v.view = id; render(); break;
      case "page": S.v.page = +id; renderVehicleResults(); root.querySelector(".fg-toolbar")?.scrollIntoView({ behavior: "smooth", block: "start" }); break;
      case "clear-filters": S.v.filter = "all"; S.v.type = "all"; S.v.q = ""; S.v.page = 1; render(); break;
      case "open-vehicle": openDrawer("vehicle", id); break;
      case "open-driver": if (D.drivers[id]) openDrawer("driver", id); break;
      case "close-drawer": S.drawer = null; render(); break;
      case "dtab": S.drawerTab = id; render(); break;
      case "export-csv": exportCsv(); break;
    }
  }

  function onInput(e: Event) {
    const t = e.target as HTMLInputElement;
    if (t.dataset.input === "vsearch") {
      S.v.q = t.value;
      S.v.page = 1;
      renderVehicleResults();
    }
  }

  function onKeydown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      if (S.drawer) {
        S.drawer = null;
        render();
        return;
      }
      if (S.menu || S.openHotspot) {
        S.menu = null;
        S.openHotspot = null;
        render();
      }
    }
    const active = document.activeElement as HTMLElement | null;
    if (e.key === "Enter" && active?.matches('tr[data-action="open-vehicle"]') && root.contains(active)) active.click();
  }

  function onMouseMove(e: MouseEvent) {
    const ktip = root.querySelector<HTMLElement>("#km-tip");
    const kg = (e.target as Element).closest?.("#km-chart g[data-ktip]") as SVGGElement | null;
    if (ktip && opts.trends) {
      if (!kg) ktip.hidden = true;
      else {
        const m = opts.trends.months[+kg.dataset.ktip!];
        const box = root.querySelector("#km-chart")!.getBoundingClientRect();
        const r = kg.getBoundingClientRect();
        ktip.innerHTML = `<div style="opacity:.7">${esc(m.label)}</div><b class="num">${nf(m.km)} km</b> · ${nf(m.trips)} trips`;
        ktip.style.left = r.left - box.left + r.width / 2 + "px";
        ktip.style.top = "40px";
        ktip.hidden = false;
      }
    }
    const tip = root.querySelector<HTMLElement>("#perf-tip");
    if (!tip) return;
    const g = (e.target as Element).closest?.("#perf-chart g[data-tip]") as SVGGElement | null;
    if (!g) {
      tip.hidden = true;
      return;
    }
    const i = +g.dataset.tip!;
    const box = root.querySelector("#perf-chart")!.getBoundingClientRect();
    const r = (g.querySelector(".bar") ?? g.querySelector(".hit"))!.getBoundingClientRect();
    tip.innerHTML = perf.onTime[i] == null
      ? `<div style="opacity:.7">${esc(perf.labels[i])}</div>${perf.trips[i] ? `${perf.trips[i]} trips, none with an expected return` : "No completed trips"}`
      : `<div style="opacity:.7">${esc(perf.labels[i])}</div><b class="num">${perf.onTime[i]}%</b> on time · <span class="num">${nf(perf.trips[i])}</span> trips`;
    tip.style.left = r.left - box.left + r.width / 2 + "px";
    tip.style.top = r.top - box.top + "px";
    tip.hidden = false;
  }

  document.addEventListener("click", onClick);
  root.addEventListener("input", onInput);
  document.addEventListener("keydown", onKeydown);
  root.addEventListener("mousemove", onMouseMove);
  render();

  return () => {
    document.removeEventListener("click", onClick);
    root.removeEventListener("input", onInput);
    document.removeEventListener("keydown", onKeydown);
    root.removeEventListener("mousemove", onMouseMove);
    document.getElementById("fg-toast")?.remove();
    root.innerHTML = "";
  };
}
