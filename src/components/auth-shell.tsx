import type { ReactNode } from "react";

export interface AuthShellProps {
  /** Card heading, e.g. "Sign in". The product name is the page's h1, rendered beside it. */
  heading: string;
  subheading?: ReactNode;
  children: ReactNode;
  /** Optional line under the card (links such as "create a demo workspace"). */
  footer?: ReactNode;
}

/**
 * Shared layout for the signed-out pages (login, accept invitation, forced password change).
 *
 * These pages predated the design system: each one centred a `max-w-sm` slate-palette card, which
 * on a desktop viewport reads as a narrow column stranded in the middle of an empty page while
 * every signed-in surface uses the tokens. This restores one responsive layout for all of them:
 *
 *   - below `lg`: one column — identity block, then the card, which grows to `max-w-md`;
 *   - `lg` and above: two columns — identity on the left, card on the right.
 *
 * Widths come from the Tailwind scale (`max-w-md`, `max-w-5xl`), never fixed pixels, so the card
 * stays legible at 320px and the pair stays centred on wide screens.
 */
export function AuthShell({ heading, subheading, children, footer }: AuthShellProps) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-canvas px-4 py-10 sm:px-6 lg:px-8">
      <div className="grid w-full max-w-5xl items-center gap-8 lg:grid-cols-2 lg:gap-16">
        <section className="max-w-md lg:max-w-none">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">Fleet governance</p>
          <h1 className="mt-2 text-[26px] font-semibold tracking-tight text-ink sm:text-[30px]">Fleet Governance <span className="text-[#B83A00]">by GenBridge</span></h1>
          <p className="mt-3 text-[13px] leading-6 text-ink-2">
            Controlled vehicle movements, gate inspections and evidence, kept separate for every company on the platform.
          </p>
          <ul className="mt-5 hidden space-y-2 text-[13px] text-ink-2 lg:block">
            <li>Approved movements and gate checks recorded against the people who performed them.</li>
            <li>Inspection evidence, compliance documents and exceptions held with their audit trail.</li>
            <li>Each company sees only its own fleet, staff and evidence.</li>
          </ul>
        </section>

        <div className="w-full max-w-md justify-self-center lg:justify-self-end">
          <div className="rounded-panel border border-line bg-panel p-lg shadow-e1 sm:p-xl">
            <h2 className="text-[18px] font-semibold tracking-tight text-ink">{heading}</h2>
            {subheading ? <p className="mt-1 text-[13px] text-ink-2">{subheading}</p> : null}
            <div className="mt-6">{children}</div>
          </div>
          {footer ? <div className="mt-4 text-center text-[13px] text-ink-2">{footer}</div> : null}
        </div>
      </div>
    </main>
  );
}
