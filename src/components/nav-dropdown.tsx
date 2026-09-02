"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";

type DropdownItem = { label: string; href: string };

/**
 * Replaces a native <details>/<summary> dropdown: closed <details> content
 * in current Chromium is hidden via content-visibility, which establishes
 * CSS containment and makes the <details> element (not the viewport) the
 * containing block for any position:fixed descendant — silently laying the
 * panel out far off-screen even while "closed" and inflating the page's
 * scrollWidth. Rendering the panel only while actually open sidesteps that
 * entirely: there is nothing in the DOM to mis-position when closed.
 */
export function NavDropdown({ label, items }: { label: string; items: DropdownItem[] }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        // Native <details>/<summary> keeps focus on the trigger when
        // dismissed with Escape; a keyboard user closing this dropdown
        // should land back there too, not lose their place to <body>.
        triggerRef.current?.focus();
      }
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex cursor-pointer items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300"
      >
        {label}
        <span aria-hidden="true" className={`text-[10px] transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
      </button>
      {open ? (
        // Anchored to the viewport (fixed), not the trigger — the nav bar
        // scrolls horizontally at narrow widths, so a trigger-relative
        // panel could still be positioned far enough right to extend past
        // the visible viewport edge. A viewport-anchored panel is safely
        // on-screen regardless of which trigger opened it.
        <div className="fixed right-2 top-14 z-20 w-56 max-w-[calc(100vw-1rem)] rounded-lg border border-slate-800 bg-slate-900 py-1 shadow-xl">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              prefetch={false}
              onClick={() => setOpen(false)}
              className="block whitespace-nowrap px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300"
            >
              {item.label}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}
