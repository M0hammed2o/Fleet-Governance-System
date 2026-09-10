"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Button } from "./button";

function useOverlayBehavior(open: boolean, onClose: () => void) {
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    panelRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab" || !panelRef.current) return;
      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), textarea, input, select, [tabindex]:not([tabindex="-1"])',
      );
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused?.focus();
    };
  }, [open, onClose]);

  return panelRef;
}

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** One decision, two buttons max — never a form longer than the viewport. */
  actions?: ReactNode;
}

/** Centered, 560px, one decision — never nests. Prefer Drawer for anything longer. */
export function Modal({ open, onClose, title, children, actions }: ModalProps) {
  const panelRef = useOverlayBehavior(open, onClose);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-chrome-900/40 p-4 sm:p-0">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gb-modal-title"
        tabIndex={-1}
        onClick={(event) => event.stopPropagation()}
        className="max-h-[calc(100vh-2rem)] w-full max-w-[560px] overflow-y-auto rounded-overlay bg-panel p-xl shadow-e3 focus:outline-none"
      >
        <h2 id="gb-modal-title" className="text-[21px] font-semibold text-ink">
          {title}
        </h2>
        <div className="mt-3 text-[13px] text-ink-2">{children}</div>
        {actions ? <div className="mt-6 flex justify-end gap-2.5">{actions}</div> : null}
      </div>
      {/* Backdrop dismiss */}
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="fixed inset-0 -z-10 cursor-default"
      />
    </div>
  );
}

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}

/** 480px, right side — advanced filters, previews, evidence. Prefer this over a modal. */
export function Drawer({ open, onClose, title, children }: DrawerProps) {
  const panelRef = useOverlayBehavior(open, onClose);
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-chrome-900/40">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="gb-drawer-title"
        tabIndex={-1}
        className="h-full w-full max-w-[480px] overflow-y-auto bg-panel p-xl shadow-e3 focus:outline-none"
      >
        <div className="flex items-center justify-between">
          <h2 id="gb-drawer-title" className="text-[21px] font-semibold text-ink">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-control p-1.5 text-ink-2 hover:bg-raised"
          >
            ×
          </button>
        </div>
        <div className="mt-4 text-[13px] text-ink-2">{children}</div>
      </div>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="fixed inset-0 -z-10 cursor-default"
      />
    </div>
  );
}

export interface ConfirmDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  /** State the consequence and irreversibility plainly. */
  consequence: ReactNode;
  confirmLabel?: string;
  destructive?: boolean;
  /** Worst-case actions (e.g. blocking a vehicle) require typing this exact value to confirm. */
  requireTypedConfirmation?: string;
  loading?: boolean;
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  consequence,
  confirmLabel = "Confirm",
  destructive = true,
  requireTypedConfirmation,
  loading = false,
}: ConfirmDialogProps) {
  const panelRef = useOverlayBehavior(open, onClose);
  const [typedValue, setTypedValue] = useState("");
  // Reset the typed-confirmation field whenever the dialog transitions to
  // open — adjusted during render (not a useEffect) per React's "you might
  // not need an effect" guidance, since this component stays mounted while
  // closed and an effect here would cause a visible cascading re-render.
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setTypedValue("");
  }

  if (!open) return null;

  const typedOk =
    !requireTypedConfirmation || typedValue.trim() === requireTypedConfirmation;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-chrome-900/40 p-4">
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="gb-confirm-title"
        tabIndex={-1}
        className="w-full max-w-[440px] rounded-overlay bg-panel p-xl shadow-e3 focus:outline-none"
      >
        <h2 id="gb-confirm-title" className="text-[21px] font-semibold text-ink">
          {title}
        </h2>
        <div className="mt-2.5 rounded-control bg-crit-tint p-3 text-[12.8px] text-crit-dark">
          {consequence}
        </div>
        {requireTypedConfirmation ? (
          <label className="mt-3 block text-[11.5px] font-semibold text-ink-2">
            Type <span className="font-mono">{requireTypedConfirmation}</span> to confirm
            <input
              type="text"
              value={typedValue}
              onChange={(event) => setTypedValue(event.target.value)}
              className="mt-1 h-[36px] w-full rounded-control border border-line-strong px-2.5 font-mono text-[14px] uppercase focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
            />
          </label>
        ) : null}
        <div className="mt-6 flex justify-end gap-2.5">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={destructive ? "destructive-primary" : "primary"}
            onClick={onConfirm}
            loading={loading}
            disabled={requireTypedConfirmation ? !typedOk : false}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
      <button
        type="button"
        aria-label="Close"
        onClick={onClose}
        className="fixed inset-0 -z-10 cursor-default"
      />
    </div>
  );
}
