# Browser (Playwright) failure classification

**Run analysed:** SHA `7971dde`, 2026-09-19, `npx playwright test`
**Result:** 32 passed · 13 failed · 2 did not run · 47.4 min
**Environment during the run:** ~1.0–1.9 GB free RAM, paging ≈9,800/sec, a transient 3.1 GB
`java` process competing. Postgres did **not** restart (`RestartCount=0`, `OOMKilled=false`), so
database instability is ruled out as the cause.

---

## 1. Evidence handling — a mistake to avoid repeating

Playwright clears `test-results/` at the start of every run. After the full run I re-ran
individual specs to characterise them, which **destroyed the `error-context.md`, screenshots and
traces for 9 of the 13 failures**. Only the four I read before re-running are classified below.

**Next session: copy `test-results/` to a timestamped folder before running anything else.**

```
cp -r test-results "test-results-$(date +%Y%m%d-%H%M%S)"
```

Consider enabling `trace: "retain-on-failure"` and `video: "retain-on-failure"` in the Playwright
config for the pilot-hardening period.

---

## 2. Classification

| # | Spec | Classification | Confidence | Evidence |
|---|---|---|---|---|
| 1 | `responsive-and-accessibility-qa.spec.ts:14` | **PRODUCT DEFECT — RESPONSIVE** | Confirmed | `/gate` horizontal overflow 53px at 390px. Offender: `BUTTON` with `w-full sm:w-auto`, right edge 432px in a 390px viewport. `/dispatch` passed (it precedes `/gate` in the route list) |
| 2 | `pilot-readiness.spec.ts:100` | **PRODUCT DEFECT — RESPONSIVE (probable, same root cause)** | High | Asserts "critical pilot pages remain named and overflow-free at **gate viewports**". Same page, same assertion family as #1 |
| 3 | `navigation.spec.ts:53` | **HYDRATION / READINESS RACE** | High | See §3 |
| 4 | `navigation.spec.ts:122` | **HYDRATION / READINESS RACE** | High | See §3 |
| 5 | `navigation.spec.ts:141` | **HYDRATION / READINESS RACE** | High | See §3 |
| 6 | `billing-workflow.spec.ts:30` | **UNKNOWN** | — | Evidence destroyed |
| 7 | `billing-workflow.spec.ts:147` | **UNKNOWN** | — | Evidence destroyed |
| 8 | `customer-onboarding-journey.spec.ts:91` | **UNKNOWN** | — | Evidence destroyed |
| 9 | `document-centre-workflow.spec.ts:12` | **UNKNOWN** | — | Evidence destroyed |
| 10 | `facial-verification-gate-smoke.spec.ts:25` | **UNKNOWN** | — | Evidence destroyed. Needs a fake-camera browser flag; a likely environment/capability issue rather than a product defect, but unproven |
| 11 | `facial-verification-gate-smoke.spec.ts:50` | **UNKNOWN** | — | Evidence destroyed |
| 12 | `investigation-workflow.spec.ts:36` | **UNKNOWN** | — | Evidence destroyed |
| 13 | `phase18a-demo-workflow.spec.ts:24` | **UNKNOWN** | — | Evidence destroyed |
| 14 | `retention-management.spec.ts:27` | **UNKNOWN** | — | Evidence destroyed |
| 15 | `retention-management.spec.ts:43` | **UNKNOWN** | — | Evidence destroyed |

Rows 3–5: only `navigation.spec.ts:53` appeared in the full run's failure list. `:122` and `:141`
failed when the file was run **in isolation** (3 failed / 6 passed). That difference is itself
unexplained and may relate to the "2 did not run" entries — treat the navigation suite as
order- or state-sensitive until proven otherwise.

Counting: the full run listed 13 failures; the table has 15 rows because two navigation cases
were observed only in the isolated run.

---

## 3. Navigation diagnosis

All three navigation failures share one shape, and the six passing tests share the opposite:

- **Failing:** click a dropdown group button (`Fleet`, `Settings`), then expect a link inside it
  (`Tyre layouts`, `Staff`, `Billing`) to become visible. Fails with `element(s) not found` after
  the full 30s timeout.
- **Passing:** assert top-level links, or assert `toHaveCount(0)` for links that must not exist.
  None of them opens a dropdown.

`src/components/nav-shell.tsx` implements groups as a React `useState` toggle:

```tsx
const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
...
<button onClick={() => setOpenGroups(prev => ({ ...prev, [entry.label]: !open }))}
        aria-expanded={open}>
{open ? ( <ul>…group links…</ul> ) : null}
```

The logic is correct. The problem is timing: the server-rendered HTML contains a
`<button aria-expanded="false">` that **looks** interactive, but until React hydrates, no click
handler is attached. Playwright clicks it immediately, the click is swallowed, and the assertion
waits 30s for a link that will never appear. Under `next dev` with on-demand compilation on a
paging machine, hydration can take many seconds.

This is a real product concern, not only a test concern — a guard tapping a nav group on a slow
tablet gets the same dead control.

### Recommended fix — NOT applied in this session

Two options, in order of preference:

1. **Make the nav work without JavaScript.** Replace the button + conditional list with native
   `<details>`/`<summary>`. Opening then requires no hydration at all, keyboard support and the
   implicit expanded state come from the platform, and the race disappears rather than being
   waited on.
2. **Expose a readiness signal** (e.g. `data-hydrated="true"` set on the nav after mount) and have
   the specs await it before clicking. Honest, but it leaves the dead-control window in the
   product.

**Why it was not done here:** this is the primary navigation of every page, and this session had
no way to run TypeScript, Vitest or Playwright (Docker daemon down, 0.53 GB free RAM). Refactoring
app-wide navigation blind risks breaking every screen to fix three tests. It needs a session with
a working verification environment.

Do **not** "fix" these by raising timeouts or weakening the RBAC assertions — those assertions
(`toHaveCount(0)` for links a role must not see) are the point of the suite.

---

## 4. Fixed in this session

`2953490` — `/gate` search row now stacks below the `sm` breakpoint
(`flex flex-col gap-2 sm:flex-row`), so `size="lg"`'s own `w-full sm:w-auto` is used as intended
instead of claiming 100% of a horizontal flex container. Expected to clear rows #1 and #2.

**Unverified.** ESLint on the file passes; no browser run was possible.

---

## 5. Next session, in order

1. Start Docker, confirm `gate-fleet-governance-postgres` healthy, free RAM to ~5 GB.
2. `cp -r test-results test-results-<timestamp>` **before** any run.
3. Full `npx playwright test`, then **preserve the artefacts**.
4. Confirm rows #1 and #2 are cleared by `2953490`.
5. Classify the 9 UNKNOWN rows from fresh artefacts.
6. Decide the navigation fix (prefer `<details>`/`<summary>`) and implement it with tests running.
7. Only then Gate A.
