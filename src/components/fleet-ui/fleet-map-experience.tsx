"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import "leaflet/dist/leaflet.css";
import type * as Leaflet from "leaflet";
import type { MapPosition } from "@/lib/repositories/fleet-map-experience-repository";
import type { FleetDriverView, FleetVehicleView } from "@/lib/repositories/fleet-overview-repository";
import { FLEET_TYPES } from "@/lib/fleet-ui/vehicle-types";
import { CORRIDORS, PLACES, corridorPath } from "@/lib/fleet-demo/demo-geo";
import { icon } from "./icons";

type MapVehicle = FleetVehicleView & {
  group: "trucks" | "sales" | "company";
  maintenance: boolean;
  available: boolean;
  activeTrip: { id: string; ref: string; type: string; from: string; to: string; purpose: string | null; departedAt: string | null; expectedReturnAt: string | null; track: MapPosition[] } | null;
  position: MapPosition | null;
};
interface MapState { tenant: { name: string; demo: boolean }; drivers: Record<string, FleetDriverView>; vehicles: MapVehicle[]; simulation: boolean; generatedAt: string; can: { viewDrivers: boolean; viewMedia: boolean } }
interface TripRow { id: string; ref: string; type: string; status: string; from: string; to: string; purpose: string | null; cargo: string | null; driver: { id: string; name: string }; departedAt: string | null; returnedAt: string | null; km: number | null; points: number }
interface Track { movementId: string; ref?: string; from?: string; to?: string; points: MapPosition[] }

const FILTERS = [
  ["all", "All vehicles"], ["trucks", "Trucks"], ["sales", "Sales vehicles"], ["company", "Company vehicles"], ["available", "Available"], ["active", "Active trips"], ["maintenance", "Maintenance"],
] as const;
type FilterKey = (typeof FILTERS)[number][0];
const STATUS_LABEL: Record<string, string> = { on_route: "On route", loading: "Preparing", at_gate: "At gate", delayed: "Overdue", issue: "Issue detected", idle: "Idle" };
const SPEEDS = [60, 300, 1200, 3600];
const fmtTime = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", hour: "2-digit", minute: "2-digit", hour12: false });
const fmtDate = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short" });
const fmtDateTime = new Intl.DateTimeFormat("en-ZA", { timeZone: "Africa/Johannesburg", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
const isoDay = (d: Date) => new Date(d.getTime() + 2 * 3_600_000).toISOString().slice(0, 10);

function matchesFilter(v: MapVehicle, f: FilterKey) {
  if (f === "all") return true;
  if (f === "trucks" || f === "sales" || f === "company") return v.group === f;
  if (f === "available") return v.available;
  if (f === "active") return !!v.activeTrip && !v.maintenance;
  return v.maintenance;
}

function Svg({ name, size = 16 }: { name: string; size?: number }) {
  return <span style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: icon(name, size) }} />;
}

function interpolate(points: MapPosition[], t: number): [number, number] | null {
  if (!points.length) return null;
  const times = points.map((p) => Date.parse(p.at));
  if (t <= times[0]) return [points[0].lat, points[0].lng];
  for (let i = 1; i < points.length; i++) {
    if (t <= times[i]) {
      const f = (t - times[i - 1]) / Math.max(1, times[i] - times[i - 1]);
      return [points[i - 1].lat + (points[i].lat - points[i - 1].lat) * f, points[i - 1].lng + (points[i].lng - points[i - 1].lng) * f];
    }
  }
  const last = points[points.length - 1];
  return [last.lat, last.lng];
}

export function FleetMapExperience({ initialVehicleId }: { initialVehicleId?: string | null }) {
  const [data, setData] = useState<MapState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterKey>("all");
  const [selectedId, setSelectedId] = useState<string | null>(initialVehicleId ?? null);
  const [basemap, setBasemap] = useState<"online" | "offline">("online");
  const [tileProblem, setTileProblem] = useState(false);
  const [range, setRange] = useState(() => ({ from: isoDay(new Date(Date.now() - 14 * 86_400_000)), to: isoDay(new Date()) }));
  const [trips, setTrips] = useState<TripRow[] | null>(null);
  const [tripsError, setTripsError] = useState<string | null>(null);
  const [track, setTrack] = useState<Track | null>(null);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(300);
  const [clock, setClock] = useState<number | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);

  const mapDiv = useRef<HTMLDivElement>(null);
  const L = useRef<typeof Leaflet | null>(null);
  const map = useRef<Leaflet.Map | null>(null);
  const layers = useRef<{ tiles?: Leaflet.TileLayer; offline?: Leaflet.LayerGroup; markers?: Leaflet.LayerGroup; trip?: Leaflet.LayerGroup; playhead?: Leaflet.CircleMarker }>({});
  const [mapReady, setMapReady] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/fleet-map/state", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Could not load the fleet map");
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load the fleet map");
    }
  }, []);
  useEffect(() => {
    queueMicrotask(load);
    const timer = window.setInterval(load, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  /* map init */
  useEffect(() => {
    let cancelled = false;
    void import("leaflet").then((mod) => {
      if (cancelled || !mapDiv.current || map.current) return;
      const Lf = (mod as unknown as { default?: typeof Leaflet }).default ?? (mod as unknown as typeof Leaflet);
      L.current = Lf;
      const m = Lf.map(mapDiv.current, { zoomControl: true, attributionControl: true }).setView([-28.6, 28.8], 6);
      map.current = m;
      let ok = 0;
      let failed = 0;
      const tiles = Lf.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", { maxZoom: 18, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">OpenStreetMap</a> contributors', className: "fg-map-tiles" });
      tiles.on("tileload", () => { ok += 1; });
      tiles.on("tileerror", () => {
        failed += 1;
        if (failed >= 4 && ok === 0) { setTileProblem(true); setBasemap("offline"); }
      });
      layers.current.tiles = tiles;
      const offline = Lf.layerGroup();
      for (const c of Object.values(CORRIDORS)) Lf.polyline(corridorPath(c), { color: "#9AA0A8", weight: 2, dashArray: "4 6", interactive: false }).addTo(offline);
      for (const [key, p] of Object.entries(PLACES)) {
        const major = ["durban", "johannesburg", "pretoria", "pmb", "richardsBay", "newcastle", "capeTown", "bloemfontein", "ladysmith", "harrismith"].includes(key);
        const mk = Lf.circleMarker(p.at, { radius: major ? 4 : 2.5, color: "#464A51", weight: 1, fillColor: "#fff", fillOpacity: 1, interactive: false }).addTo(offline);
        if (major) mk.bindTooltip(p.name.split(":")[0], { permanent: true, direction: "right", className: "fg-map-city" });
      }
      layers.current.offline = offline;
      layers.current.markers = Lf.layerGroup().addTo(m);
      layers.current.trip = Lf.layerGroup().addTo(m);
      setMapReady(true);
    });
    return () => {
      cancelled = true;
      map.current?.remove();
      map.current = null;
    };
  }, []);

  /* basemap switch */
  useEffect(() => {
    const m = map.current;
    const { tiles, offline } = layers.current;
    if (!mapReady || !m || !tiles || !offline) return;
    if (basemap === "online") { offline.remove(); tiles.addTo(m); } else { tiles.remove(); offline.addTo(m); }
  }, [basemap, mapReady]);

  const visible = useMemo(() => (data ? data.vehicles.filter((v) => matchesFilter(v, filter)) : []), [data, filter]);
  const selected = data?.vehicles.find((v) => v.id === selectedId) ?? null;
  const driver = selected?.driver && data ? data.drivers[selected.driver] ?? null : null;

  /* markers */
  useEffect(() => {
    const Lf = L.current;
    const group = layers.current.markers;
    if (!mapReady || !Lf || !group) return;
    group.clearLayers();
    for (const v of visible) {
      if (!v.position) continue;
      const glyph = v.group === "trucks" ? "truck" : v.group === "sales" ? "user" : "cargo";
      const html = `<div class="fg-mk st-${v.status}${v.id === selectedId ? " sel" : ""}${v.position.synthetic ? " sim" : ""}">${icon(glyph, 14)}</div>`;
      const marker = Lf.marker([v.position.lat, v.position.lng], { icon: Lf.divIcon({ html, className: "fg-mk-wrap", iconSize: [30, 30], iconAnchor: [15, 15] }), title: `${v.code} · ${v.reg}`, keyboard: true });
      marker.bindTooltip(`<b>${v.code}</b> · ${v.type ? FLEET_TYPES[v.type].short : "Type not set"} · ${STATUS_LABEL[v.status]}`, { direction: "top", offset: [0, -14] });
      marker.on("click", () => setSelectedId(v.id));
      marker.addTo(group);
    }
  }, [visible, selectedId, mapReady]);

  /* selection → active trip track + history */
  useEffect(() => {
    queueMicrotask(() => {
      setTrack(null);
      setPlaying(false);
      setClock(null);
      setPhotoUrl(null);
    });
    if (!selectedId) return;
    const v = data?.vehicles.find((x) => x.id === selectedId);
    if (v?.position && map.current) map.current.setView([v.position.lat, v.position.lng], Math.max(map.current.getZoom(), 8), { animate: true });
    // selectedId/range are the triggers; data refreshes must not reset the panel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  useEffect(() => {
    if (!selectedId) return;
    let cancelled = false;
    queueMicrotask(() => { setTrips(null); setTripsError(null); });
    fetch(`/api/fleet-map/history?vehicleId=${encodeURIComponent(selectedId)}&from=${range.from}&to=${range.to}`, { cache: "no-store" })
      .then(async (r) => { const b = await r.json(); if (!r.ok) throw new Error(b.error ?? "Could not load trips"); return b.trips as TripRow[]; })
      .then((t) => !cancelled && setTrips(t))
      .catch((e: unknown) => !cancelled && setTripsError(e instanceof Error ? e.message : "Could not load trips"));
    return () => { cancelled = true; };
  }, [selectedId, range]);

  useEffect(() => {
    if (!driver?.photoMediaId || !data?.can.viewMedia) return;
    let cancelled = false;
    fetch(`/api/media/${encodeURIComponent(driver.photoMediaId)}`).then((r) => (r.ok ? r.json() : null)).then((j) => !cancelled && setPhotoUrl(j?.url ?? null)).catch(() => undefined);
    return () => { cancelled = true; };
  }, [driver?.photoMediaId, data?.can.viewMedia]);

  /* draw the selected trip (loaded track, else active trip so far) */
  const shownPoints = useMemo(() => track?.points ?? data?.vehicles.find((v) => v.id === selectedId)?.activeTrip?.track ?? [], [track, data, selectedId]);
  useEffect(() => {
    const Lf = L.current;
    const group = layers.current.trip;
    if (!mapReady || !Lf || !group) return;
    group.clearLayers();
    layers.current.playhead = undefined;
    if (shownPoints.length < 2) return;
    const latlngs = shownPoints.map((p) => [p.lat, p.lng] as [number, number]);
    Lf.polyline(latlngs, { color: "#FF5B14", weight: 4, opacity: 0.9 }).addTo(group);
    shownPoints.forEach((p, i) => {
      if (i % Math.max(1, Math.floor(shownPoints.length / 60)) !== 0) return;
      Lf.circleMarker([p.lat, p.lng], { radius: 3, color: "#121316", weight: 1, fillColor: "#fff", fillOpacity: 1 })
        .bindTooltip(`${fmtDateTime.format(new Date(p.at))}${p.speed != null ? ` · ${Math.round(p.speed)} km/h` : ""}${p.synthetic ? " · simulated" : ""}`)
        .addTo(group);
    });
    layers.current.playhead = Lf.circleMarker(latlngs[0], { radius: 9, color: "#fff", weight: 3, fillColor: "#FF5B14", fillOpacity: 1 }).addTo(group);
    if (track) map.current?.fitBounds(Lf.latLngBounds(latlngs), { padding: [40, 40] });
  }, [shownPoints, track, mapReady]);

  /* playback */
  const t0 = shownPoints.length ? Date.parse(shownPoints[0].at) : 0;
  const t1 = shownPoints.length ? Date.parse(shownPoints[shownPoints.length - 1].at) : 0;
  useEffect(() => {
    if (!playing || !shownPoints.length) return;
    let last = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const dt = now - last;
      last = now;
      setClock((c) => {
        const next = (c ?? t0) + dt * speed;
        if (next >= t1) { setPlaying(false); return t1; }
        return next;
      });
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, speed, t0, t1, shownPoints.length]);
  useEffect(() => {
    const ph = layers.current.playhead;
    if (!ph || clock == null) return;
    const p = interpolate(shownPoints, clock);
    if (p) ph.setLatLng(p);
  }, [clock, shownPoints]);

  async function openTrip(id: string) {
    const r = await fetch(`/api/fleet-map/track?movementId=${encodeURIComponent(id)}`, { cache: "no-store" });
    const body = await r.json();
    if (r.ok) { setTrack(body); setClock(null); setPlaying(false); }
  }

  const counts = useMemo(() => Object.fromEntries(FILTERS.map(([k]) => [k, data ? data.vehicles.filter((v) => matchesFilter(v, k)).length : 0])) as Record<FilterKey, number>, [data]);
  const note = shownPoints.find((p) => p.note)?.note ?? null;
  const thumb = selected?.type && selected.color ? `/fleet-ui/vehicles/thumbs/${selected.type}-${selected.color}.webp` : null;

  return (
    <div className="fg-root fg-page">
      <div className="fg-page-head">
        <div>
          <h1 className="fg-h1">Fleet Map{data?.tenant.demo ? <span className="fg-demo-tag">Demonstration tenant</span> : null}</h1>
          <p className="fg-sub">Where each vehicle was last reported, active trips and trip history with playback.</p>
        </div>
        <div className="fg-actions">
          <div className="fg-seg fg-seg-text" role="group" aria-label="Basemap">
            <button type="button" aria-pressed={basemap === "online"} onClick={() => setBasemap("online")}>Map tiles</button>
            <button type="button" aria-pressed={basemap === "offline"} onClick={() => setBasemap("offline")}>Offline basemap</button>
          </div>
        </div>
      </div>

      {data?.simulation && (
        <div className="fg-sim-banner" role="status">
          <Svg name="alert" size={18} />
          <div><b>Simulation mode.</b> Positions on this map are simulated and follow illustrative paths between towns (straight segments, not road-snapped routes). They are not live GPS telemetry.</div>
        </div>
      )}
      {tileProblem && basemap === "offline" && (
        <div className="fg-sim-banner info" role="status"><Svg name="info" size={18} /><div>Map tiles could not be loaded (no internet?). Showing the offline basemap: reference towns and illustrative corridors only.</div></div>
      )}
      {error && <div className="fg-empty" role="alert"><b>Fleet map could not be loaded</b><p className="fg-muted">{error}</p></div>}

      <div className="fg-filters fg-map-filters" role="group" aria-label="Vehicle filter">
        {FILTERS.map(([k, label]) => (
          <button key={k} type="button" className="fg-filter" aria-pressed={filter === k} onClick={() => setFilter(k)}>{label}<span className="ct num">{counts[k]}</span></button>
        ))}
      </div>

      <div className="fg-map-layout">
        <section className="fg-card fg-map-card" aria-label="Map">
          <div ref={mapDiv} className="fg-map" role="application" aria-label="Fleet map. Use the vehicle list or tab to markers." />
          {basemap === "offline" && <div className="fg-map-offline-note">Offline basemap · approximate town positions · illustrative corridors</div>}
          {shownPoints.length > 1 && (
            <div className="fg-float fg-playback" aria-label="Trip playback">
              <button type="button" className="fg-btn sm primary" onClick={() => { if (clock != null && clock >= t1) setClock(t0); setPlaying((p) => !p); }} aria-label={playing ? "Pause playback" : "Play trip"}>
                {playing ? "Pause" : "Play"}
              </button>
              <input type="range" min={t0} max={t1} step={60_000} value={clock ?? t0} onChange={(e) => { setPlaying(false); setClock(Number(e.target.value)); }} aria-label="Playback position" />
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="Playback speed" className="fg-btn sm">
                {SPEEDS.map((s) => <option key={s} value={s}>{s >= 3600 ? `${s / 3600} h/s` : `${s / 60} min/s`}</option>)}
              </select>
              <span className="fg-small num">{fmtDateTime.format(new Date(clock ?? t0))}</span>
            </div>
          )}
        </section>

        <aside className="fg-map-side">
          {!selected && (
            <section className="fg-card">
              <h3 className="fg-card-title"><span className="ico"><Svg name="pin" /></span>Vehicles ({visible.length})</h3>
              <ul className="fg-map-list">
                {visible.map((v) => (
                  <li key={v.id}><button type="button" onClick={() => setSelectedId(v.id)}>
                    <span className={`fg-dot st-${v.status}`} /><b>{v.code}</b> <span className="fg-muted">{v.reg}</span>
                    <span className="fg-small fg-muted" style={{ marginLeft: "auto" }}>{v.maintenance ? "Maintenance" : STATUS_LABEL[v.status]}</span>
                  </button></li>
                ))}
              </ul>
            </section>
          )}
          {selected && (
            <section className="fg-card" aria-label="Vehicle details">
              <div className="fg-card-head">
                <div style={{ minWidth: 0 }}>
                  <div className="fg-label">{selected.code} · {selected.reg} · {selected.type ? FLEET_TYPES[selected.type].short : "Type not set"}</div>
                  <h2 style={{ margin: "2px 0 4px", fontSize: 18 }}>{selected.model}</h2>
                  <span className={`fg-pill st-${selected.status}`} title={selected.statusDetail}>{selected.maintenance ? "Maintenance" : STATUS_LABEL[selected.status]}</span>
                </div>
                <button type="button" className="fg-icon-btn" onClick={() => setSelectedId(null)} aria-label="Close vehicle details"><Svg name="x" /></button>
              </div>
              {thumb && <img src={thumb} alt={`${selected.model} render`} className="fg-vimg" style={{ margin: "4px 0 10px" }} />}
              <div className="fg-driver" style={{ marginBottom: 12 }}>
                {photoUrl ? <img className="fg-photo" src={photoUrl} alt={`Photo of ${driver?.name}`} /> : <span className="fg-photo fg-photo-initials" aria-hidden="true">{driver?.initials ?? "—"}</span>}
                <div style={{ minWidth: 0 }}>
                  <div className="fg-label">Driver</div>
                  {driver ? <Link className="fg-link" href={driver.href}>{driver.name}</Link> : <span className="fg-muted">{data?.can.viewDrivers ? "Unassigned" : "Needs driver access"}</span>}
                  {driver && <div className="fg-small fg-muted">{driver.licence}</div>}
                </div>
              </div>
              <div className="fg-dl">
                <div><span className="fg-label">{selected.position?.synthetic ? "Last simulated position" : "Last reported position"}</span><strong>{selected.position ? `${selected.position.lat.toFixed(4)}, ${selected.position.lng.toFixed(4)}` : "No position recorded"}</strong></div>
                <div><span className="fg-label">Timestamp</span><strong>{selected.position ? fmtDateTime.format(new Date(selected.position.at)) : "—"}</strong></div>
                <div><span className="fg-label">Trip</span><strong>{selected.activeTrip ? `${selected.activeTrip.from} → ${selected.activeTrip.to}` : "No active trip"}</strong></div>
                <div><span className="fg-label">Departed · due back</span><strong>{selected.activeTrip?.departedAt ? fmtTime.format(new Date(selected.activeTrip.departedAt)) : "—"} · {selected.activeTrip?.expectedReturnAt ? fmtDateTime.format(new Date(selected.activeTrip.expectedReturnAt)) : "—"}</strong></div>
              </div>
              <div className="fg-actions" style={{ marginTop: 12, flexWrap: "wrap" }}>
                <Link className="fg-btn sm" href={selected.href}>Vehicle record</Link>
                <Link className="fg-btn sm" href={`/dashboard?vehicle=${selected.id}`}>View on dashboard</Link>
                {selected.activeTrip && <Link className="fg-btn sm" href={`/admin/movements/${selected.activeTrip.id}`}>Trip {selected.activeTrip.ref}</Link>}
                {selected.activeTrip && <button type="button" className="fg-btn sm primary" onClick={() => void openTrip(selected.activeTrip!.id)}>Replay active trip</button>}
              </div>
            </section>
          )}
          {selected && (
            <section className="fg-card" aria-label="Trip history">
              <h3 className="fg-card-title"><span className="ico"><Svg name="calendar" /></span>Trip history</h3>
              <div className="fg-map-range">
                <label>From <input type="date" value={range.from} max={range.to} onChange={(e) => setRange((r) => ({ ...r, from: e.target.value }))} /></label>
                <label>To <input type="date" value={range.to} min={range.from} onChange={(e) => setRange((r) => ({ ...r, to: e.target.value }))} /></label>
              </div>
              {tripsError && <p className="fg-small" role="alert">{tripsError}</p>}
              {!trips && !tripsError && <p className="fg-small fg-muted">Loading trips…</p>}
              {trips && (
                <>
                  <p className="fg-small fg-muted">{trips.length} trips · {trips.reduce((a, t) => a + (t.km ?? 0), 0).toLocaleString("en-ZA")} km (odometer, completed trips)</p>
                  <ul className="fg-map-trips">
                    {trips.map((t) => (
                      <li key={t.id}>
                        <button type="button" onClick={() => void openTrip(t.id)} aria-pressed={track?.movementId === t.id} disabled={!t.points}>
                          <span className="fg-small num" style={{ width: 54 }}>{t.departedAt ? fmtDate.format(new Date(t.departedAt)) : "—"}</span>
                          <span style={{ minWidth: 0, flex: 1 }}>
                            <b>{t.to}</b>
                            <span className="fg-small fg-muted" style={{ display: "block" }}>{t.ref} · {t.type.replaceAll("_", " ").toLowerCase()} · {t.driver.name}</span>
                          </span>
                          <span className="fg-small num" style={{ textAlign: "right" }}>{t.km != null ? `${t.km} km` : t.status === "IN_PROGRESS" ? "on trip" : "—"}<span className="fg-muted" style={{ display: "block" }}>{t.points ? `${t.points} pts` : "no track"}</span></span>
                        </button>
                      </li>
                    ))}
                    {!trips.length && <li className="fg-small fg-muted">No trips in this period.</li>}
                  </ul>
                  <p className="fg-small fg-muted">Tracks are recorded for the last 45 days of simulated history.</p>
                </>
              )}
              {note && <p className="fg-small fg-muted" style={{ marginTop: 8 }}>{note}</p>}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
