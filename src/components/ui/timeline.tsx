import type { ReactNode } from "react";
import type { StatusTone } from "./status-badge";

export interface TimelineEntry {
  id: string;
  timeLabel: string;
  dayLabel?: string;
  title: string;
  detail?: ReactNode;
  actorLabel?: string;
  tone?: StatusTone;
}

const DOT_TONE_CLASS: Record<StatusTone, string> = {
  ok: "bg-ok-strong",
  warn: "bg-warn-strong",
  crit: "bg-crit-strong",
  pending: "bg-pending-strong",
  review: "bg-review-strong",
  out: "bg-out-strong",
  neutral: "bg-neutral-strong",
};

export interface TimelineProps {
  entries: TimelineEntry[];
  /** e.g. "14 entries · immutable · retained 7 years." */
  retentionStatement?: string;
  onAddToAuditPack?: () => void;
}

/** Append-only audit trail — who/what/when + previous→new value. */
export function Timeline({ entries, retentionStatement, onAddToAuditPack }: TimelineProps) {
  return (
    <div>
      {(retentionStatement || onAddToAuditPack) && (
        <div className="mb-3 flex items-center justify-between text-[11.5px] text-ink-3">
          <span>{retentionStatement}</span>
          {onAddToAuditPack ? (
            <button
              type="button"
              onClick={onAddToAuditPack}
              className="font-semibold text-accent hover:underline"
            >
              Add to audit pack
            </button>
          ) : null}
        </div>
      )}
      <ol>
        {entries.map((entry, index) => (
          <li key={entry.id} className="flex gap-3">
            <div className="w-[86px] shrink-0 pt-0.5 text-right font-mono text-[10.5px] text-ink-3">
              <div>{entry.timeLabel}</div>
              {entry.dayLabel ? <div>{entry.dayLabel}</div> : null}
            </div>
            <div className="flex flex-col items-center">
              <span
                className={`h-[9px] w-[9px] shrink-0 rounded-full ${DOT_TONE_CLASS[entry.tone ?? "neutral"]}`}
                aria-hidden="true"
              />
              {index < entries.length - 1 ? (
                <span className="mt-0.5 w-px flex-1 bg-line" aria-hidden="true" />
              ) : null}
            </div>
            <div className="flex-1 pb-4">
              <p className="text-[12.8px] font-semibold text-ink">{entry.title}</p>
              {entry.detail ? (
                <p className="mt-0.5 text-[12.2px] text-ink-2">{entry.detail}</p>
              ) : null}
              {entry.actorLabel ? (
                <p className="mt-0.5 font-mono text-[10.5px] text-ink-3">{entry.actorLabel}</p>
              ) : null}
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
