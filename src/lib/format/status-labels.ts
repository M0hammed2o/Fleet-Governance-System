/**
 * WS9 — generic fallback for turning a raw backend enum value
 * (SCREAMING_SNAKE_CASE) into readable text, for the many status/type/
 * severity/outcome fields across the app that don't yet have a bespoke
 * label map. Prefer a dedicated map (e.g. documents/status-labels.ts) when
 * one exists for a given enum; use this when there isn't one, so the raw
 * enum string is never shown to a user.
 */
export function humanizeStatus(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^\w/, (c) => c.toUpperCase());
}
