import type { HTMLAttributes, ReactNode } from "react";

/** General-purpose content panel — replaces the ad hoc
 * "rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" idiom repeated per page. */
export function Card({
  className = "",
  children,
  ...rest
}: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={`rounded-panel border border-line bg-panel p-lg shadow-e1 ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export type SignalTileWeight = "primary" | "exception" | "standard" | "context";

export interface SignalTileProps {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  weight?: SignalTileWeight;
  tone?: "ok" | "warn" | "crit" | "neutral";
  className?: string;
}

const TONE_FIGURE_CLASS: Record<NonNullable<SignalTileProps["tone"]>, string> = {
  ok: "text-ok-strong",
  warn: "text-warn-strong",
  crit: "text-crit-strong",
  neutral: "text-ink",
};

/**
 * Signal/KPI tile — three weights so a screen of 10+ numbers doesn't all shout
 * at once (design handoff §"Cards & signal tiles"). Every figure should carry
 * a denominator/period via `detail` — a bare number is not information.
 */
export function SignalTile({
  label,
  value,
  detail,
  weight = "standard",
  tone = "neutral",
  className = "",
}: SignalTileProps) {
  if (weight === "primary") {
    return (
      <div className={`rounded-panel bg-chrome-900 p-lg text-white ${className}`}>
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-inv-3">
          {label}
        </p>
        <p className="mt-1 font-mono text-[38px] font-semibold leading-none">{value}</p>
        {detail ? <p className="mt-2 text-[12px] text-ink-inv-2">{detail}</p> : null}
      </div>
    );
  }

  if (weight === "exception") {
    return (
      <div
        className={`rounded-panel border border-line border-l-[3px] bg-panel p-lg ${
          tone === "ok"
            ? "border-l-ok-strong"
            : tone === "warn"
              ? "border-l-warn-strong"
              : "border-l-crit-strong"
        } ${className}`}
      >
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">
          {label}
        </p>
        <p className={`mt-1 font-mono text-[33px] font-semibold leading-none ${TONE_FIGURE_CLASS[tone]}`}>
          {value}
        </p>
        {detail ? <p className="mt-2 text-[12px] text-ink-2">{detail}</p> : null}
      </div>
    );
  }

  if (weight === "context") {
    return (
      <div className={`rounded-panel bg-sunken p-md ${className}`}>
        <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">
          {label}
        </p>
        <p className="mt-1 font-mono text-[25px] font-semibold leading-none text-ink-2">
          {value}
        </p>
        {detail ? <p className="mt-1 text-[11.5px] text-ink-3">{detail}</p> : null}
      </div>
    );
  }

  return (
    <div className={`rounded-panel border border-line bg-panel p-lg ${className}`}>
      <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">
        {label}
      </p>
      <p className="mt-1 font-mono text-[33px] font-semibold leading-none text-ink">
        {value}
      </p>
      {detail ? <p className="mt-2 text-[12px] text-ink-2">{detail}</p> : null}
    </div>
  );
}
