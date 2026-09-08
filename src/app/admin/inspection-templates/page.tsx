"use client";

import { useCallback, useEffect, useState } from "react";
import { Button, Card, Input, Select, StatusBadge } from "@/components/ui";

type Section = "DRIVER_AUTHORISATION" | "VEHICLE_IDENTITY" | "EXTERIOR_CONDITION" | "LIGHTS" | "TYRES_WHEELS" | "OPERATIONAL_INFO" | "LOAD_VERIFICATION";
type ResponseType = "CHECK" | "READING" | "TEXT";
type Direction = "BOTH" | "DEPARTURE" | "RETURN";
type CadenceType = "EVERY_MOVEMENT" | "TIME_INTERVAL" | "DISTANCE_INTERVAL" | "TIME_OR_DISTANCE_INTERVAL";
type EvidenceRequirement = "NEVER" | "ON_PROBLEM" | "ALWAYS";
type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

interface ItemDraft {
  key: string;
  section: Section;
  label: string;
  responseType: ResponseType;
  unit: string;
  isRequired: boolean;
  direction: Direction;
  cadenceType: CadenceType;
  cadenceIntervalDays: string;
  cadenceIntervalKm: string;
  evidenceRequirement: EvidenceRequirement;
  defaultExceptionSeverity: Severity | "";
}

interface TemplateItem {
  id: string;
  section: Section;
  label: string;
  responseType: ResponseType;
  unit: string | null;
  isRequired: boolean;
  direction: Direction;
  cadenceType: CadenceType;
  cadenceIntervalDays: number | null;
  cadenceIntervalKm: number | null;
  evidenceRequirement: EvidenceRequirement;
  defaultExceptionSeverity: Severity | null;
}

interface Template {
  id: string;
  name: string;
  description: string | null;
  vehicleCategory: string | null;
  version: number;
  isActive: boolean;
  items: TemplateItem[];
}

const SECTIONS: { value: Section; label: string }[] = [
  { value: "DRIVER_AUTHORISATION", label: "Driver & authorisation" },
  { value: "VEHICLE_IDENTITY", label: "Vehicle identity" },
  { value: "EXTERIOR_CONDITION", label: "Exterior condition" },
  { value: "LIGHTS", label: "Lights" },
  { value: "TYRES_WHEELS", label: "Tyres & wheels" },
  { value: "OPERATIONAL_INFO", label: "Operational info" },
  { value: "LOAD_VERIFICATION", label: "Load verification" },
];
const VEHICLE_CATEGORIES = ["TRUCK", "BAKKIE_PICKUP", "VAN", "PASSENGER", "SALES_REPRESENTATIVE", "TRAILER", "PLANT_EQUIPMENT", "LIGHT_COMMERCIAL", "OTHER", "CUSTOM"];

function newItemDraft(): ItemDraft {
  return {
    key: crypto.randomUUID(),
    section: "EXTERIOR_CONDITION",
    label: "",
    responseType: "CHECK",
    unit: "",
    isRequired: true,
    direction: "BOTH",
    cadenceType: "EVERY_MOVEMENT",
    cadenceIntervalDays: "",
    cadenceIntervalKm: "",
    evidenceRequirement: "ON_PROBLEM",
    defaultExceptionSeverity: "",
  };
}

function draftFromExisting(item: TemplateItem): ItemDraft {
  return {
    key: item.id,
    section: item.section,
    label: item.label,
    responseType: item.responseType,
    unit: item.unit ?? "",
    isRequired: item.isRequired,
    direction: item.direction,
    cadenceType: item.cadenceType,
    cadenceIntervalDays: item.cadenceIntervalDays != null ? String(item.cadenceIntervalDays) : "",
    cadenceIntervalKm: item.cadenceIntervalKm != null ? String(item.cadenceIntervalKm) : "",
    evidenceRequirement: item.evidenceRequirement,
    defaultExceptionSeverity: item.defaultExceptionSeverity ?? "",
  };
}

function cadenceSummary(item: TemplateItem): string {
  if (item.cadenceType === "EVERY_MOVEMENT") return "Every movement";
  const parts: string[] = [];
  if (item.cadenceIntervalDays) parts.push(`every ${item.cadenceIntervalDays} day${item.cadenceIntervalDays === 1 ? "" : "s"}`);
  if (item.cadenceIntervalKm) parts.push(`every ${item.cadenceIntervalKm.toLocaleString()} km`);
  return parts.join(" or ") || "Not configured";
}

function directionLabel(direction: Direction): string {
  return direction === "BOTH" ? "Every leg" : direction === "DEPARTURE" ? "Departure only" : "Return only";
}

function itemsPayload(drafts: ItemDraft[]) {
  return drafts
    .filter((d) => d.label.trim())
    .map((d) => ({
      section: d.section,
      label: d.label.trim(),
      responseType: d.responseType,
      unit: d.unit.trim() || undefined,
      isRequired: d.isRequired,
      direction: d.direction,
      cadenceType: d.cadenceType,
      cadenceIntervalDays: d.cadenceIntervalDays ? Number(d.cadenceIntervalDays) : undefined,
      cadenceIntervalKm: d.cadenceIntervalKm ? Number(d.cadenceIntervalKm) : undefined,
      evidenceRequirement: d.evidenceRequirement,
      defaultExceptionSeverity: d.defaultExceptionSeverity || undefined,
    }));
}

function ItemEditorRow({ draft, onChange, onRemove }: { draft: ItemDraft; onChange: (next: ItemDraft) => void; onRemove: () => void }) {
  return (
    <div className="rounded-panel border border-line bg-panel p-md">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <Input placeholder="Check label, e.g. 'Tyre visual check'" value={draft.label} onChange={(e) => onChange({ ...draft, label: e.target.value })} className="lg:col-span-2" />
        <Select value={draft.section} onChange={(e) => onChange({ ...draft, section: e.target.value as Section })}>
          {SECTIONS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
        </Select>
        <Select value={draft.responseType} onChange={(e) => onChange({ ...draft, responseType: e.target.value as ResponseType })}>
          <option value="CHECK">Pass/fail check</option>
          <option value="READING">Reading (e.g. mm, %, km)</option>
          <option value="TEXT">Free text</option>
        </Select>
      </div>
      {draft.responseType === "READING" && (
        <Input className="mt-2 w-32" placeholder="Unit (mm, %, L…)" value={draft.unit} onChange={(e) => onChange({ ...draft, unit: e.target.value })} />
      )}

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-[11px] font-semibold text-ink-2">Applies to
          <Select className="mt-1" value={draft.direction} onChange={(e) => onChange({ ...draft, direction: e.target.value as Direction })}>
            <option value="BOTH">Every leg (departure &amp; return)</option>
            <option value="DEPARTURE">Departure only</option>
            <option value="RETURN">Return only</option>
          </Select>
        </label>
        <label className="text-[11px] font-semibold text-ink-2">Frequency
          <Select className="mt-1" value={draft.cadenceType} onChange={(e) => onChange({ ...draft, cadenceType: e.target.value as CadenceType })}>
            <option value="EVERY_MOVEMENT">Every movement</option>
            <option value="TIME_INTERVAL">Every N days</option>
            <option value="DISTANCE_INTERVAL">Every N km</option>
            <option value="TIME_OR_DISTANCE_INTERVAL">Every N days or N km, whichever first</option>
          </Select>
        </label>
        {(draft.cadenceType === "TIME_INTERVAL" || draft.cadenceType === "TIME_OR_DISTANCE_INTERVAL") && (
          <label className="text-[11px] font-semibold text-ink-2">Days between checks
            <Input className="mt-1" type="number" min={1} value={draft.cadenceIntervalDays} onChange={(e) => onChange({ ...draft, cadenceIntervalDays: e.target.value })} />
          </label>
        )}
        {(draft.cadenceType === "DISTANCE_INTERVAL" || draft.cadenceType === "TIME_OR_DISTANCE_INTERVAL") && (
          <label className="text-[11px] font-semibold text-ink-2">Km between checks
            <Input className="mt-1" type="number" min={1} value={draft.cadenceIntervalKm} onChange={(e) => onChange({ ...draft, cadenceIntervalKm: e.target.value })} />
          </label>
        )}
      </div>

      <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-[11px] font-semibold text-ink-2">Evidence
          <Select className="mt-1" value={draft.evidenceRequirement} onChange={(e) => onChange({ ...draft, evidenceRequirement: e.target.value as EvidenceRequirement })}>
            <option value="NEVER">Never required</option>
            <option value="ON_PROBLEM">Required only if a problem is reported</option>
            <option value="ALWAYS">Always required (policy/audit)</option>
          </Select>
        </label>
        <label className="text-[11px] font-semibold text-ink-2">If failed, raise
          <Select className="mt-1" value={draft.defaultExceptionSeverity} onChange={(e) => onChange({ ...draft, defaultExceptionSeverity: e.target.value as Severity | "" })}>
            <option value="">No automatic exception</option>
            <option value="LOW">Low-severity exception</option>
            <option value="MEDIUM">Medium-severity exception</option>
            <option value="HIGH">High-severity exception (escalates)</option>
            <option value="CRITICAL">Critical exception (escalates)</option>
          </Select>
        </label>
        <label className="flex items-end gap-1.5 text-[13px] text-ink-2">
          <input type="checkbox" checked={draft.isRequired} onChange={(e) => onChange({ ...draft, isRequired: e.target.checked })} /> Required item
        </label>
        <div className="flex items-end justify-end">
          <Button type="button" variant="destructive-secondary" size="sm" onClick={onRemove}>Remove</Button>
        </div>
      </div>
    </div>
  );
}

function TemplateEditor({
  title,
  initialItems,
  showNameAndCategory,
  onSubmit,
  onCancel,
  submitLabel,
}: {
  title: string;
  initialItems: ItemDraft[];
  showNameAndCategory: boolean;
  onSubmit: (input: { name?: string; vehicleCategory?: string; description: string; items: ItemDraft[] }) => Promise<void>;
  onCancel: () => void;
  submitLabel: string;
}) {
  const [name, setName] = useState("");
  const [vehicleCategory, setVehicleCategory] = useState("");
  const [description, setDescription] = useState("");
  const [items, setItems] = useState<ItemDraft[]>(initialItems.length ? initialItems : [newItemDraft()]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    if (showNameAndCategory && !name.trim()) { setError("Name is required."); return; }
    if (items.every((d) => !d.label.trim())) { setError("At least one inspection item is required."); return; }
    setBusy(true);
    try {
      await onSubmit({ name: showNameAndCategory ? name.trim() : undefined, vehicleCategory: showNameAndCategory ? vehicleCategory || undefined : undefined, description, items });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the template");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="space-y-4">
      <h2 className="text-[15px] font-semibold text-ink">{title}</h2>
      {showNameAndCategory && (
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-[11.5px] font-semibold text-ink-2">Template name<Input className="mt-1" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Standard Truck Inspection" /></label>
          <label className="text-[11.5px] font-semibold text-ink-2">Vehicle category<Select className="mt-1" value={vehicleCategory} onChange={(e) => setVehicleCategory(e.target.value)}><option value="">Applies to every category</option>{VEHICLE_CATEGORIES.map((c) => <option key={c} value={c}>{c.replaceAll("_", " ")}</option>)}</Select></label>
        </div>
      )}
      <label className="block text-[11.5px] font-semibold text-ink-2">Description (optional)<Input className="mt-1" value={description} onChange={(e) => setDescription(e.target.value)} /></label>

      <div className="space-y-3">
        {items.map((draft, index) => (
          <ItemEditorRow
            key={draft.key}
            draft={draft}
            onChange={(next) => setItems((current) => current.map((d, i) => (i === index ? next : d)))}
            onRemove={() => setItems((current) => current.filter((_, i) => i !== index))}
          />
        ))}
      </div>
      <Button type="button" variant="secondary" onClick={() => setItems((current) => [...current, newItemDraft()])}>Add another check</Button>

      {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}

      <div className="flex gap-2">
        <Button disabled={busy} loading={busy} loadingText="Saving…" onClick={() => void submit()}>{submitLabel}</Button>
        <Button variant="tertiary" onClick={onCancel}>Cancel</Button>
      </div>
    </Card>
  );
}

export default function InspectionTemplatesPage() {
  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [newVersionForId, setNewVersionForId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/inspection-templates");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load inspection templates");
      setTemplates(data.templates);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => { queueMicrotask(load); }, [load]);

  async function createTemplate(input: { name?: string; vehicleCategory?: string; description: string; items: ItemDraft[] }) {
    const res = await fetch("/api/admin/inspection-templates", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: input.name, vehicleCategory: input.vehicleCategory, description: input.description || undefined, items: itemsPayload(input.items) }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Could not create the template");
    setCreating(false);
    await load();
  }

  async function publishNewVersion(templateId: string, input: { description: string; items: ItemDraft[] }) {
    const res = await fetch(`/api/admin/inspection-templates/${templateId}/new-version`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ description: input.description || undefined, items: itemsPayload(input.items) }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Could not publish the new version");
    setNewVersionForId(null);
    await load();
  }

  const active = templates.filter((t) => t.isActive);

  return (
    <main className="min-h-screen bg-canvas p-4 sm:p-8">
      <div className="mx-auto max-w-4xl space-y-6">
        <div>
          <h1 className="text-[30px] font-semibold text-ink">Inspection schedules</h1>
          <p className="mt-1 text-[13px] text-ink-2">
            Configure what your team checks, how often, and what evidence is required. A guard only ever sees what&apos;s actually due for a
            vehicle on that leg — not a full checklist on every movement.
          </p>
        </div>

        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}

        {!creating && (
          <Button onClick={() => setCreating(true)}>New inspection template</Button>
        )}
        {creating && (
          <TemplateEditor
            title="New inspection template"
            initialItems={[newItemDraft()]}
            showNameAndCategory
            submitLabel="Create template"
            onCancel={() => setCreating(false)}
            onSubmit={createTemplate}
          />
        )}

        {loading && <p className="text-[13px] text-ink-3">Loading…</p>}

        <div className="space-y-4">
          {active.map((template) => (
            <Card key={template.id}>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-[15px] font-semibold text-ink">{template.name}</h2>
                  <p className="text-[11.5px] text-ink-3">{template.vehicleCategory ? template.vehicleCategory.replaceAll("_", " ") : "Applies to every category"} · v{template.version} · {template.items.length} check{template.items.length === 1 ? "" : "s"}</p>
                  {template.description && <p className="mt-1 text-[13px] text-ink-2">{template.description}</p>}
                </div>
                <StatusBadge status="active" label="Active" />
              </div>

              <ul className="mt-3 divide-y divide-line-soft text-[13px]">
                {template.items.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <span className="text-ink">{item.label}</span>
                    <span className="text-[11.5px] text-ink-3">{directionLabel(item.direction)} · {cadenceSummary(item)}{item.evidenceRequirement !== "NEVER" ? ` · evidence ${item.evidenceRequirement === "ALWAYS" ? "always" : "if problem"}` : ""}</span>
                  </li>
                ))}
                {template.items.length === 0 && <li className="py-2 text-ink-3">No checks configured.</li>}
              </ul>

              {newVersionForId !== template.id && (
                <Button variant="secondary" size="sm" className="mt-3" onClick={() => setNewVersionForId(template.id)}>Edit (publishes a new version)</Button>
              )}
              {newVersionForId === template.id && (
                <div className="mt-3">
                  <TemplateEditor
                    title={`New version of "${template.name}"`}
                    initialItems={template.items.map(draftFromExisting)}
                    showNameAndCategory={false}
                    submitLabel="Publish new version"
                    onCancel={() => setNewVersionForId(null)}
                    onSubmit={(input) => publishNewVersion(template.id, input)}
                  />
                </div>
              )}
            </Card>
          ))}
          {!loading && active.length === 0 && !creating && (
            <Card><p className="text-[13px] text-ink-2">No inspection templates yet. Create one above to control what your team checks and how often.</p></Card>
          )}
        </div>
      </div>
    </main>
  );
}
