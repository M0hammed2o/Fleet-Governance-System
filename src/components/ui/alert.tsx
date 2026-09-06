import type { ReactNode } from "react";

export type AlertTone = "ok" | "warn" | "crit" | "info";

const TONE_CLASSES: Record<AlertTone, string> = {
  ok: "border-l-ok-strong bg-ok-tint text-ok-dark",
  warn: "border-l-warn-strong bg-warn-tint text-warn-dark",
  crit: "border-l-crit-strong bg-crit-tint text-crit-dark",
  info: "border-l-accent bg-accent-tint text-accent-on-tint",
};

export interface AlertProps {
  tone: AlertTone;
  title: ReactNode;
  children?: ReactNode;
  /** Shown as a chip when the alert prevents an operation from proceeding. */
  blocking?: boolean;
  actions?: ReactNode;
}

/** Headline states the consequence, not the internal rule — e.g. "Vehicle
 * cannot depart — PDP expired 2 days ago", never "Compliance exception #402". */
export function Alert({ tone, title, children, blocking = false, actions }: AlertProps) {
  return (
    <div
      role={tone === "crit" ? "alert" : "status"}
      className={`rounded-panel border-l-[3px] p-md ${TONE_CLASSES[tone]}`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <p className="text-[13px] font-semibold">{title}</p>
        {blocking ? (
          <span className="rounded-badge bg-crit-strong px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
            Blocking
          </span>
        ) : null}
      </div>
      {children ? <div className="mt-1 text-[12.2px]">{children}</div> : null}
      {actions ? <div className="mt-2.5 flex flex-wrap gap-2.5">{actions}</div> : null}
    </div>
  );
}
