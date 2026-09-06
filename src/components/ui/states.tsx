import type { ReactNode } from "react";

export interface EmptyStateProps {
  title: string;
  detail?: ReactNode;
  tone?: "good" | "neutral";
  action?: ReactNode;
}

/** An empty state must say whether it's good news, not just render a blank list. */
export function EmptyState({ title, detail, tone = "neutral", action }: EmptyStateProps) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-panel border border-dashed border-line-strong bg-sunken px-lg py-2xl text-center">
      {tone === "good" ? (
        <span
          className="flex h-6 w-6 items-center justify-center rounded-full bg-ok-strong text-[12px] font-bold text-white"
          aria-hidden="true"
        >
          ✓
        </span>
      ) : null}
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {detail ? <p className="max-w-md text-[13px] text-ink-2">{detail}</p> : null}
      {action ? <div className="mt-2">{action}</div> : null}
    </div>
  );
}

export interface PermissionEmptyStateProps {
  resourceLabel: string;
  onRequestAccess?: () => void;
}

/** Withheld states must name the role and offer a path to request access. */
export function PermissionEmptyState({ resourceLabel, onRequestAccess }: PermissionEmptyStateProps) {
  return (
    <EmptyState
      title={`You cannot view ${resourceLabel}`}
      detail="Your role does not include this permission. The rest of this page remains visible."
      action={
        onRequestAccess ? (
          <button
            type="button"
            onClick={onRequestAccess}
            className="text-[12.8px] font-semibold text-accent hover:underline"
          >
            Request access
          </button>
        ) : undefined
      }
    />
  );
}

export function ErrorState({
  title = "This page could not load",
  detail,
  reference,
  onRetry,
}: {
  title?: string;
  detail?: ReactNode;
  reference?: string;
  onRetry?: () => void;
}) {
  return (
    <div className="rounded-panel border border-crit-line bg-crit-tint px-lg py-xl text-center">
      <p className="text-[15px] font-semibold text-crit-dark">{title}</p>
      {detail ? <p className="mt-1 text-[13px] text-crit-dark">{detail}</p> : null}
      <p className="mt-1 text-[13px] text-crit-dark">Nothing has been changed.</p>
      {reference ? (
        <p className="mt-1 font-mono text-[11.5px] text-crit-dark">Reference {reference}</p>
      ) : null}
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-control border border-crit-line bg-white px-3 py-1.5 text-[12.8px] font-semibold text-crit-dark hover:bg-crit-tint"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

/** Skeleton matches content shape — never a centred spinner over a known layout. */
export function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      className={`animate-[gbShimmer_1.3s_linear_infinite] rounded-control bg-[linear-gradient(90deg,#EFF1F1,#E3E5E5_40%,#EFF1F1_80%)] bg-[length:320px_100%] ${className}`}
      aria-hidden="true"
    />
  );
}

export function LoadingState({ label = "Loading…" }: { label?: string }) {
  return (
    <div role="status" className="flex items-center gap-2 py-lg text-[13px] text-ink-2">
      <span
        className="h-4 w-4 animate-[gbSpin_.7s_linear_infinite] rounded-full border-2 border-accent border-t-transparent"
        aria-hidden="true"
      />
      {label}
    </div>
  );
}
