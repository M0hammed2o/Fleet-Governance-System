"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoutButton } from "@/components/logout-button";
import { Drawer } from "@/components/ui/overlay";

export type NavLink = { label: string; href: string };
export type NavGroup = { label: string; items: NavLink[] };
export type NavEntry = NavLink | NavGroup;

function isGroup(entry: NavEntry): entry is NavGroup {
  return "items" in entry;
}

function isActive(pathname: string, href: string) {
  return href === "/dashboard" ? pathname === href : pathname.startsWith(href);
}

function NavList({
  entries,
  onNavigate,
  dark = true,
}: {
  entries: NavEntry[];
  onNavigate?: () => void;
  dark?: boolean;
}) {
  const pathname = usePathname();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});

  const itemInactive = dark
    ? "font-normal text-ink-inv-2 hover:bg-chrome-700"
    : "font-normal text-ink-2 hover:bg-raised";
  const groupLabel = dark
    ? "text-ink-inv-3 hover:bg-chrome-700"
    : "text-ink-3 hover:bg-raised";
  const divider = dark ? "border-line-dark" : "border-line";

  return (
    <ul className="flex flex-col gap-0.5">
      {entries.map((entry) => {
        if (!isGroup(entry)) {
          const active = isActive(pathname, entry.href);
          return (
            <li key={entry.href}>
              <Link
                href={entry.href}
                prefetch={false}
                onClick={onNavigate}
                className={`flex min-h-[38px] items-center rounded-control px-3 text-[13px] transition-colors ${
                  active
                    ? "relative bg-brand font-semibold text-white before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-accent-bright"
                    : itemInactive
                }`}
              >
                {entry.label}
              </Link>
            </li>
          );
        }

        const hasActiveChild = entry.items.some((item) => isActive(pathname, item.href));
        const open = openGroups[entry.label] ?? hasActiveChild ?? false;

        return (
          <li key={entry.label}>
            <button
              type="button"
              onClick={() => setOpenGroups((prev) => ({ ...prev, [entry.label]: !open }))}
              aria-expanded={open}
              className={`flex min-h-[38px] w-full items-center justify-between rounded-control px-3 text-[10.5px] font-semibold uppercase tracking-wider ${groupLabel}`}
            >
              {entry.label}
              <span aria-hidden="true">{open ? "−" : "+"}</span>
            </button>
            {open ? (
              <ul className={`ml-1.5 flex flex-col gap-0.5 border-l pl-2 ${divider}`}>
                {entry.items.map((item) => {
                  const active = isActive(pathname, item.href);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        prefetch={false}
                        onClick={onNavigate}
                        className={`flex min-h-[36px] items-center rounded-control px-3 text-[13px] transition-colors ${
                          active
                            ? "relative bg-brand font-semibold text-white before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-accent-bright"
                            : itemInactive
                        }`}
                      >
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Wordmark() {
  return (
    <Link href="/dashboard" prefetch={false} className="flex items-center gap-2 px-1">
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[6px] bg-accent text-[12px] font-bold text-white">
        G
      </span>
      <span className="text-[13px] font-bold tracking-tight text-white">GENBRIDGE</span>
    </Link>
  );
}

export function NavShell({ entries, roleName }: { entries: NavEntry[]; roleName: string }) {
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <>
      {/* Desktop / tablet rail */}
      <aside className="hidden shrink-0 flex-col border-r border-line-dark bg-chrome-900 lg:flex lg:w-[214px]">
        <div className="flex h-14 items-center border-b border-line-dark px-3">
          <Wordmark />
        </div>
        <nav aria-label="Primary navigation" className="flex-1 overflow-y-auto px-2 py-3">
          <NavList entries={entries} />
        </nav>
        <div className="border-t border-line-dark px-3 py-3">
          <p className="text-[11.5px] font-medium text-ink-inv-2">{roleName}</p>
          <div className="mt-2">
            <LogoutButton />
          </div>
        </div>
      </aside>

      {/* Mobile top bar */}
      <div className="flex h-14 items-center justify-between border-b border-line-dark bg-chrome-900 px-3 lg:hidden">
        <Wordmark />
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-ink-inv-3">{roleName}</span>
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            className="flex h-[44px] w-[44px] items-center justify-center rounded-control text-white hover:bg-chrome-700"
          >
            <span className="text-[20px] leading-none" aria-hidden="true">
              ☰
            </span>
          </button>
        </div>
      </div>
      <Drawer open={mobileOpen} onClose={() => setMobileOpen(false)} title="Menu">
        <NavList entries={entries} onNavigate={() => setMobileOpen(false)} />
        <div className="mt-4 border-t border-line pt-3">
          <LogoutButton />
        </div>
      </Drawer>
    </>
  );
}
