"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, Button, Input, Alert, BinaryChoice } from "@/components/ui";

const CATEGORY_LABELS: Record<string, string> = {
  DOCUMENT_EXPIRING: "Document expiry",
  OVERDUE_RETURN: "Overdue vehicle",
  MOVEMENT_AWAITING_APPROVAL: "Approval required",
  VEHICLE_POLICY_VIOLATION: "Serious tracker/gate mismatch",
  TRACKER_UNAVAILABLE: "Tracker unavailable",
  GOVERNANCE_INDICATOR: "Serious driving-risk event",
  VEHICLE_DEFECT: "Vehicle defect/block",
  INVESTIGATION_ASSIGNED: "Investigation escalation",
  UNEXPECTED_STOP: "Unexpected stop",
};

interface Preference {
  optedIn: boolean;
  phoneNumber: string | null;
  enabledCategories: string[];
}

export default function WhatsAppPreferencesPage() {
  const [preference, setPreference] = useState<Preference | null>(null);
  const [categories, setCategories] = useState<string[]>([]);
  const [phoneInput, setPhoneInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/whatsapp-preferences");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load WhatsApp preferences");
      setPreference(data.preference);
      setCategories(data.availableCategories);
      setPhoneInput(data.preference.phoneNumber ?? "");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  async function save(next: Preference) {
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/whatsapp-preferences", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(next),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save");
        return;
      }
      setPreference(data.preference);
      setMessage("WhatsApp preferences saved.");
    } finally {
      setSaving(false);
    }
  }

  if (!preference) return <p className="text-[13px] text-ink-2">Loading…</p>;

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div>
        <h1 className="text-[15px] font-semibold text-ink">WhatsApp notifications</h1>
        <p className="mt-1 text-[13px] text-ink-2">
          In-app notifications always apply regardless of this setting. WhatsApp requires a pre-approved message
          template per category before anything is actually sent — until this tenant&apos;s templates are approved,
          opting in prepares the configuration but no message is delivered outside the app.
        </p>
      </div>

      {error && <Alert tone="crit" title={error} />}
      {message && <Alert tone="ok" title={message} />}

      <Card>
        <div className="space-y-4">
          <div>
            <p className="mb-1.5 text-[12.8px] font-semibold text-ink">Send notifications over WhatsApp</p>
            <BinaryChoice
              trueLabel="Enabled"
              falseLabel="Disabled"
              value={preference.optedIn}
              onChange={(optedIn) => setPreference({ ...preference, optedIn })}
            />
          </div>

          <label className="block text-[12.8px] font-semibold text-ink">
            WhatsApp phone number
            <Input
              className="mt-1"
              value={phoneInput}
              onChange={(e) => setPhoneInput(e.target.value)}
              placeholder="+27821234567"
            />
          </label>

          <div>
            <p className="mb-1.5 text-[12.8px] font-semibold text-ink">Categories</p>
            <div className="space-y-1.5">
              {categories.map((category) => (
                <label key={category} className="flex items-center gap-2 text-[13px] text-ink-2">
                  <input
                    type="checkbox"
                    checked={preference.enabledCategories.includes(category)}
                    onChange={(e) =>
                      setPreference({
                        ...preference,
                        enabledCategories: e.target.checked
                          ? [...preference.enabledCategories, category]
                          : preference.enabledCategories.filter((c) => c !== category),
                      })
                    }
                  />
                  {CATEGORY_LABELS[category] ?? category}
                </label>
              ))}
            </div>
          </div>

          <Button
            disabled={saving}
            onClick={() => save({ ...preference, phoneNumber: phoneInput.trim() || null })}
          >
            {saving ? "Saving…" : "Save"}
          </Button>
        </div>
      </Card>
    </div>
  );
}
