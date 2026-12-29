"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { icon } from "@/components/fleet-ui/icons";

export type HeaderLink = { label: string; href: string; icon?: string };
export type HeaderGroup = { label: string; items: HeaderLink[] };

function Icon({ name, size = 17 }: { name: string; size?: number }) {
  return <span style={{ display: "inline-flex" }} dangerouslySetInnerHTML={{ __html: icon(name, size) }} />;
}

function isActive(pathname: string, href: string) {
  if (href === "/dashboard") return pathname === "/dashboard";
  if (href === "/gate") return pathname === "/gate";
  return pathname === href || pathname.startsWith(href + "/");
}

/**
 * App header from the approved v0.3 design (prototype `header()`), used on
 * every signed-in page. The link lists arrive already filtered server-side by
 * hasPermission(); hiding a link is a convenience, each route still enforces
 * its own permission.
 */
export function AppHeader({
  primary,
  more,
  user,
  tenantName,
  mustChangePassword,
}: {
  primary: HeaderLink[];
  more: HeaderGroup[];
  user: { name: string; role: string; initials: string };
  tenantName: string;
  mustChangePassword: boolean;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const [menu, setMenu] = useState<null | "more" | "user">(null);
  const [query, setQuery] = useState("");
  const wrapRef = useRef<HTMLElement>(null);

  useEffect(() => {
    function onDoc(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setMenu(null);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setMenu(null);
      const tag = (document.activeElement?.tagName ?? "").toLowerCase();
      if (e.key === "/" && tag !== "input" && tag !== "textarea" && tag !== "select") {
        const el = document.getElementById("gsearch");
        if (el && el.offsetParent) {
          e.preventDefault();
          el.focus();
        }
      }
    }
    document.addEventListener("click", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("click", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  // Every API already refuses a temporary credential; this sends its holder to the one page that works.
  const forcePasswordChange = mustChangePassword && pathname !== "/change-password";
  useEffect(() => {
    if (forcePasswordChange) router.replace("/change-password");
  }, [forcePasswordChange, router]);

  const moreActive = more.some((g) => g.items.some((i) => isActive(pathname, i.href)));

  async function signOut() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <div className="fg-root fg-page" style={{ paddingBottom: 0, paddingTop: 16 }}>
      <header className="fg-header" ref={wrapRef}>
        <Link className="fg-brand" href="/dashboard" prefetch={false} aria-label="Fleet Governance by GenBridge, home">
          <span className="fg-brand-mark" aria-hidden="true">
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 17.5h18" /><path d="M4.5 17.5C6 11 9 8 12 8s6 3 7.5 9.5" /><path d="M8 17.5v-5.2M12 17.5V8M16 17.5v-5.2" /></svg>
          </span>
          <span><div className="fg-brand-name">Fleet Governance</div><div className="fg-brand-sub">by GenBridge</div></span>
        </Link>
        <nav className="fg-nav" aria-label="Primary navigation">
          {primary.map((item, index) => (
            <Link key={item.href} href={item.href} prefetch={false} className={`fg-nav-item${index >= 2 ? " is-compact" : ""}`} title={item.label} aria-current={isActive(pathname, item.href) ? "page" : undefined} onClick={() => setMenu(null)}>
              <Icon name={item.icon ?? "layers"} />
              <span className="lbl">{item.label}</span>
            </Link>
          ))}
          {more.length > 0 && (
            <button type="button" className="fg-nav-item" aria-haspopup="menu" aria-expanded={menu === "more"} aria-current={moreActive ? "page" : undefined} onClick={(e) => { e.stopPropagation(); setMenu(menu === "more" ? null : "more"); }}>
              <Icon name="grid" />
              <span className="lbl">More</span>
              <Icon name="chevDown" size={14} />
            </button>
          )}
        </nav>
        {menu === "more" && (
          <div className="fg-menu fg-more-menu" role="menu" aria-label="More modules">
            {more.map((group) => (
              <div key={group.label} className="fg-more-group">
                <div className="fg-menu-head">{group.label}</div>
                {group.items.map((item) => (
                  <Link key={item.href} href={item.href} prefetch={false} role="menuitem" className="fg-menu-item" aria-current={isActive(pathname, item.href) ? "page" : undefined} onClick={() => setMenu(null)}>
                    {item.label}
                  </Link>
                ))}
              </div>
            ))}
          </div>
        )}
        <div className="fg-header-right">
          <form
            className="fg-search"
            id="global-search"
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              router.push(`/admin/vehicles${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ""}`);
            }}
          >
            <Icon name="search" size={16} />
            <label className="sr-only" htmlFor="gsearch">Search vehicles, drivers, registrations</label>
            <input id="gsearch" type="search" placeholder="Search fleet…" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
            <kbd>/</kbd>
          </form>
          <span className="fg-btn sm site-btn" title="Organisation"><Icon name="site" size={16} /><span>{tenantName}</span></span>
          <Link className="fg-icon-btn" href="/notifications" prefetch={false} aria-label="Notifications"><Icon name="bell" size={18} /></Link>
          <div className="fg-menu-wrap">
            <button type="button" className="fg-user-btn" aria-label="Account menu" aria-haspopup="menu" aria-expanded={menu === "user"} onClick={(e) => { e.stopPropagation(); setMenu(menu === "user" ? null : "user"); }}>
              <span className="fg-avatar" style={{ background: "#1E2024" }}>{user.initials}</span>
            </button>
            {menu === "user" && (
              <div className="fg-menu" role="menu">
                <div style={{ padding: 10 }}>
                  <div style={{ fontWeight: 700 }}>{user.name}</div>
                  <div className="fg-small fg-muted">{user.role} · {tenantName}</div>
                </div>
                <Link className="fg-menu-item" role="menuitem" href="/change-password" prefetch={false} onClick={() => setMenu(null)}><Icon name="settings" size={16} />Change password</Link>
                <button type="button" className="fg-menu-item" role="menuitem" onClick={signOut}><Icon name="logout" size={16} />Sign out</button>
              </div>
            )}
          </div>
        </div>
      </header>
    </div>
  );
}
