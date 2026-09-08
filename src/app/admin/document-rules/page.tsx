"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, Table, TableHead, TableHeaderCell, TableRow, TableCell, Select, Input, Button, Alert } from "@/components/ui";

const DOCUMENT_TYPES = ["DRIVER_LICENCE", "PDP", "VEHICLE_LICENCE", "ROADWORTHY_CERTIFICATE", "INSURANCE", "OTHER"] as const;
const ACTIONS = ["WARN", "REQUIRE_SUPERVISOR_APPROVAL", "BLOCK_CLEARANCE"] as const;
const DEFAULT_REMINDER_MILESTONE_DAYS = [30, 14, 7, 1, 0];

interface Rule {
  documentType: (typeof DOCUMENT_TYPES)[number];
  action: (typeof ACTIONS)[number];
  reminderMilestoneDays: number[];
}

function parseMilestoneInput(value: string): number[] | null {
  const trimmed = value.trim();
  if (trimmed === "") return [];
  const parts = trimmed.split(",").map((p) => p.trim());
  const parsed = parts.map((p) => Number(p));
  if (parsed.some((n) => !Number.isInteger(n) || n < 0 || n > 365)) return null;
  return parsed;
}

export default function DocumentRulesPage() {
  const [rules, setRules] = useState<Record<string, { action: string; reminderMilestoneDays: number[] }>>({});
  const [milestoneInputs, setMilestoneInputs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/document-expiry-rules");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load rules");
      const map: Record<string, { action: string; reminderMilestoneDays: number[] }> = {};
      const inputs: Record<string, string> = {};
      for (const rule of data.rules as Rule[]) {
        map[rule.documentType] = { action: rule.action, reminderMilestoneDays: rule.reminderMilestoneDays };
        inputs[rule.documentType] = rule.reminderMilestoneDays.join(", ");
      }
      setRules(map);
      setMilestoneInputs(inputs);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  async function saveRule(documentType: string, action: string, reminderMilestoneDays?: number[]) {
    setSaving(documentType);
    setError(null);
    try {
      const res = await fetch("/api/admin/document-expiry-rules", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ documentType, action, ...(reminderMilestoneDays ? { reminderMilestoneDays } : {}) }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to update rule");
        return;
      }
      setRules((prev) => ({
        ...prev,
        [documentType]: { action: data.rule.action, reminderMilestoneDays: data.rule.reminderMilestoneDays },
      }));
      setMilestoneInputs((prev) => ({ ...prev, [documentType]: data.rule.reminderMilestoneDays.join(", ") }));
    } finally {
      setSaving(null);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-[15px] font-semibold text-ink">Document expiry rules</h1>
        <p className="mt-1 text-[13px] text-ink-2">
          What happens when a document of this type is expired, and when to send proactive reminders before it
          expires. An expired document never denies a movement by itself unless you set it to &quot;Block
          clearance&quot; here.
        </p>
      </div>

      {error && <Alert tone="crit" title={error} />}

      <Card>
        {loading && <p className="text-[13px] text-ink-2">Loading…</p>}
        {!loading && (
          <>
            <Table>
              <TableHead>
                <TableRow>
                  <TableHeaderCell>Document type</TableHeaderCell>
                  <TableHeaderCell>Action when expired</TableHeaderCell>
                  <TableHeaderCell>Reminder days before expiry</TableHeaderCell>
                  <TableHeaderCell />
                </TableRow>
              </TableHead>
              <tbody>
                {DOCUMENT_TYPES.map((type) => {
                  const rule = rules[type] ?? { action: "WARN", reminderMilestoneDays: DEFAULT_REMINDER_MILESTONE_DAYS };
                  const inputValue = milestoneInputs[type] ?? DEFAULT_REMINDER_MILESTONE_DAYS.join(", ");
                  const parsedMilestones = parseMilestoneInput(inputValue);
                  const isDirty = parsedMilestones !== null && JSON.stringify(parsedMilestones) !== JSON.stringify(rule.reminderMilestoneDays);
                  return (
                    <TableRow key={type}>
                      <TableCell>{type.replace(/_/g, " ")}</TableCell>
                      <TableCell>
                        <Select
                          className="w-auto"
                          value={rule.action}
                          disabled={saving === type}
                          onChange={(e) => saveRule(type, e.target.value, rule.reminderMilestoneDays)}
                        >
                          {ACTIONS.map((a) => (
                            <option key={a} value={a}>
                              {a.replace(/_/g, " ").toLowerCase()}
                            </option>
                          ))}
                        </Select>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <Input
                            className="w-40"
                            value={inputValue}
                            onChange={(e) => setMilestoneInputs((prev) => ({ ...prev, [type]: e.target.value }))}
                            placeholder="30, 14, 7, 1, 0"
                            aria-label={`Reminder days before expiry for ${type.replace(/_/g, " ")}`}
                          />
                          {parsedMilestones === null && (
                            <span className="text-[11px] font-semibold text-crit-dark">Whole numbers 0-365, comma-separated</span>
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Button
                          size="sm"
                          disabled={saving === type || parsedMilestones === null || !isDirty}
                          onClick={() => saveRule(type, rule.action, parsedMilestones!)}
                        >
                          {saving === type ? "Saving…" : "Save"}
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </tbody>
            </Table>
          </>
        )}
      </Card>
    </div>
  );
}
