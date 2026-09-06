// Canonical status system (design handoff README §"Status system").
// One shared badge for every status pill in the product — do not hand-roll
// bg-*-50/text-*-700 pairs per page; add a StatusKey here instead.

export type StatusTone =
  | "ok"
  | "warn"
  | "crit"
  | "pending"
  | "review"
  | "out"
  | "neutral";

export type StatusShape = "circle" | "diamond" | "square";

export type StatusVariant = "tinted" | "solid" | "outline";

export type StatusKey =
  | "compliant"
  | "expiring"
  | "warning"
  | "expired"
  | "critical"
  | "pending"
  | "review"
  | "approved"
  | "rejected"
  | "out"
  | "returned"
  | "incident"
  | "active"
  | "inactive"
  | "offline"
  | "ratingGood"
  | "ratingReview"
  | "ratingSerious";

interface StatusDef {
  label: string;
  tone: StatusTone;
  shape: StatusShape;
  /** Blocking states render solid-filled by default per the design spec. */
  solid?: boolean;
}

export const STATUS_REGISTRY: Record<StatusKey, StatusDef> = {
  compliant: { label: "Compliant", tone: "ok", shape: "circle" },
  expiring: { label: "Expiring", tone: "warn", shape: "diamond" },
  warning: { label: "Warning", tone: "warn", shape: "diamond" },
  expired: { label: "Expired", tone: "crit", shape: "square", solid: true },
  critical: { label: "Critical", tone: "crit", shape: "square", solid: true },
  pending: { label: "Pending", tone: "pending", shape: "circle" },
  review: { label: "Under review", tone: "review", shape: "diamond" },
  approved: { label: "Approved", tone: "ok", shape: "circle" },
  rejected: { label: "Rejected", tone: "crit", shape: "square", solid: true },
  out: { label: "Vehicle out", tone: "out", shape: "circle" },
  returned: { label: "Vehicle returned", tone: "ok", shape: "circle" },
  incident: { label: "Incident", tone: "crit", shape: "square", solid: true },
  active: { label: "Active", tone: "ok", shape: "circle" },
  inactive: { label: "Inactive", tone: "neutral", shape: "circle" },
  offline: { label: "Offline", tone: "neutral", shape: "circle" },
  ratingGood: { label: "Good standing", tone: "ok", shape: "circle" },
  ratingReview: { label: "Review required", tone: "warn", shape: "diamond" },
  ratingSerious: {
    label: "Serious attention",
    tone: "crit",
    shape: "square",
    solid: true,
  },
};

const TONE_CLASSES: Record<
  StatusTone,
  { tint: string; solid: string; outline: string; dot: string }
> = {
  ok: {
    tint: "bg-ok-tint text-ok-dark",
    solid: "bg-ok-strong text-white",
    outline: "border border-ok-line text-ok-dark",
    dot: "bg-ok-strong",
  },
  warn: {
    tint: "bg-warn-tint text-warn-dark",
    solid: "bg-warn-strong text-white",
    outline: "border border-warn-line text-warn-dark",
    dot: "bg-warn-strong",
  },
  crit: {
    tint: "bg-crit-tint text-crit-dark",
    solid: "bg-crit-strong text-white",
    outline: "border border-crit-line text-crit-dark",
    dot: "bg-crit-strong",
  },
  pending: {
    tint: "bg-pending-tint text-pending-dark",
    solid: "bg-pending-strong text-white",
    outline: "border border-pending-line text-pending-dark",
    dot: "bg-pending-strong",
  },
  review: {
    tint: "bg-review-tint text-review-dark",
    solid: "bg-review-strong text-white",
    outline: "border border-review-line text-review-dark",
    dot: "bg-review-strong",
  },
  out: {
    tint: "bg-out-tint text-out-dark",
    solid: "bg-out-strong text-white",
    outline: "border border-out-line text-out-dark",
    dot: "bg-out-strong",
  },
  neutral: {
    tint: "bg-neutral-tint text-neutral-dark",
    solid: "bg-neutral-strong text-white",
    outline: "border border-neutral-line text-neutral-dark",
    dot: "bg-neutral-strong",
  },
};

function DotShape({
  shape,
  className,
}: {
  shape: StatusShape;
  className: string;
}) {
  if (shape === "circle") {
    return <span className={`h-1.5 w-1.5 rounded-full ${className}`} aria-hidden="true" />;
  }
  if (shape === "diamond") {
    return (
      <span
        className={`h-1.5 w-1.5 rotate-45 ${className}`}
        aria-hidden="true"
      />
    );
  }
  return <span className={`h-1.5 w-1.5 ${className}`} aria-hidden="true" />;
}

export interface StatusBadgeProps {
  status: StatusKey;
  /** Overrides the registry's default copy without changing tone/shape. */
  label?: string;
  variant?: StatusVariant;
  className?: string;
}

export function StatusBadge({
  status,
  label,
  variant,
  className = "",
}: StatusBadgeProps) {
  const def = STATUS_REGISTRY[status];
  const resolvedVariant: StatusVariant = variant ?? (def.solid ? "solid" : "tinted");
  const tone = TONE_CLASSES[def.tone];
  const surfaceClass =
    resolvedVariant === "solid"
      ? tone.solid
      : resolvedVariant === "outline"
        ? tone.outline
        : tone.tint;
  const dotClass = resolvedVariant === "solid" ? "bg-white" : tone.dot;

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-badge px-[7px] py-[3px] text-[11px] font-semibold leading-none ${surfaceClass} ${className}`}
    >
      <DotShape shape={def.shape} className={dotClass} />
      {label ?? def.label}
    </span>
  );
}
