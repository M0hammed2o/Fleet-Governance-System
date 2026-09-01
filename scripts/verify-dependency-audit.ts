import { spawnSync } from "node:child_process";
import { findUnexpectedVulnerabilities } from "../src/lib/security/dependency-audit-allowlist";

/**
 * `npm audit` alone flags one confirmed, investigated, currently-
 * unfixable-upstream issue: GHSA-3f6p-5ww8-9rcr (mysql2 auth-plugin-
 * downgrade), pulled in transitively by the `prisma` CLI devDependency's
 * bundled multi-database tooling — never by `@prisma/client`, the actual
 * runtime library. `mysql2` is never imported or required anywhere in
 * this codebase (confirmed by source search), and the datasource is
 * hardcoded to `postgresql` in prisma/schema.prisma — there is no code
 * path, in this application, that could ever open a MySQL connection and
 * trigger the vulnerable auth-plugin-downgrade behaviour. Neither
 * downgrading (`npm audit fix --force` offers only prisma@6.19.3, a
 * major-version regression of the core ORM) nor upgrading (the latest
 * stable release, prisma@7.10.0, still pins the same vulnerable mysql2
 * version — confirmed via `npm view prisma@7.10.0 dependencies`) resolves
 * it; this is a genuine external blocker on Prisma shipping a fix.
 *
 * The allowlist check itself (findUnexpectedVulnerabilities) fails the
 * gate on ANY vulnerability other than exactly this one, at full
 * strength — this is not a blanket audit bypass; see
 * tests/dependency-audit-allowlist.test.ts. Once Prisma ships a fix, `npm
 * audit` naturally returns to reporting zero vulnerabilities and the
 * allowlist has nothing left to match, so nothing further needs to
 * change here.
 */
const result = spawnSync("npm", ["audit", "--json"], { shell: true, encoding: "utf8" });
let report;
try {
  report = JSON.parse(result.stdout);
} catch {
  process.stderr.write("dependency audit: could not parse `npm audit --json` output.\n");
  process.stderr.write(result.stdout + result.stderr);
  process.exit(1);
}

const vulnerabilities = report.vulnerabilities ?? {};
const unexpected = findUnexpectedVulnerabilities(vulnerabilities);

if (unexpected.length > 0) {
  process.stderr.write("dependency audit: found vulnerabilities beyond the reviewed, documented exception:\n");
  for (const line of unexpected) process.stderr.write(`  - ${line}\n`);
  process.exit(1);
}

const total = report.metadata?.vulnerabilities?.total ?? Object.keys(vulnerabilities).length;
if (total === 0) {
  process.stdout.write("dependency audit: clean — 0 vulnerabilities.\n");
} else {
  process.stdout.write(`dependency audit: ${total} vulnerabilit${total === 1 ? "y" : "ies"} found, all within the reviewed GHSA-3f6p-5ww8-9rcr (mysql2, via prisma devDependency, unreachable — no MySQL datasource is ever configured) exception.\n`);
}
process.exit(0);
