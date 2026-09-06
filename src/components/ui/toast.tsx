"use client";

import { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

export type ToastKind = "success" | "error" | "info" | "sync-pending";

export interface ToastInput {
  title: string;
  body?: string;
  kind?: ToastKind;
  /** Sync-pending/failure toasts should persist until dealt with — pass 0 to disable auto-dismiss. */
  durationMs?: number;
}

interface ToastRecord extends ToastInput {
  id: number;
}

interface ToastContextValue {
  showToast: (toast: ToastInput) => void;
  dismissToast: (id: number) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

const KIND_CLASSES: Record<ToastKind, string> = {
  success: "border-l-ok-strong",
  error: "border-l-crit-strong",
  info: "border-l-accent",
  "sync-pending": "border-l-accent",
};

const KIND_EYEBROW: Record<ToastKind, string> = {
  success: "DONE",
  error: "FAILED",
  info: "NOTICE",
  "sync-pending": "SYNC PENDING",
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastRecord[]>([]);
  const nextId = useRef(1);

  const dismissToast = useCallback((id: number) => {
    setToasts((current) => current.filter((toast) => toast.id !== id));
  }, []);

  const showToast = useCallback(
    (toast: ToastInput) => {
      const id = nextId.current++;
      const kind = toast.kind ?? "info";
      const duration =
        toast.durationMs ?? (kind === "error" || kind === "sync-pending" ? 0 : 6000);
      setToasts((current) => [...current, { ...toast, kind, id }]);
      if (duration > 0) {
        setTimeout(() => dismissToast(id), duration);
      }
    },
    [dismissToast],
  );

  const value = useMemo(() => ({ showToast, dismissToast }), [showToast, dismissToast]);

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        className="pointer-events-none fixed inset-x-0 bottom-4 z-50 flex flex-col items-center gap-2 sm:inset-x-auto sm:right-4 sm:items-end"
        aria-live="polite"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.kind === "error" ? "alert" : "status"}
            className={`pointer-events-auto w-[calc(100vw-2rem)] max-w-[342px] rounded-panel border-l-[3px] bg-panel p-3.5 shadow-e2 ${KIND_CLASSES[toast.kind ?? "info"]}`}
          >
            <p className="font-mono text-[10px] font-semibold uppercase tracking-wider text-ink-3">
              {KIND_EYEBROW[toast.kind ?? "info"]}
            </p>
            <p className="mt-0.5 text-[12.8px] font-semibold text-ink">{toast.title}</p>
            {toast.body ? (
              <p className="mt-0.5 text-[11.8px] text-ink-2">{toast.body}</p>
            ) : null}
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              className="mt-2 text-[11.5px] font-semibold text-accent hover:underline"
            >
              Dismiss
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return context;
}
