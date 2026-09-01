/**
 * Pure allowlist-checking logic for scripts/verify-dependency-audit.mjs,
 * extracted so it can be unit tested directly against a captured `npm
 * audit --json` shape without needing to actually run npm — see that
 * script's own header comment for the full justification of why exactly
 * one advisory (GHSA-3f6p-5ww8-9rcr, mysql2 via the prisma devDependency)
 * is on this list.
 */

export type NpmAuditVia = string | { name?: string; url?: string };
export type NpmAuditVulnerabilityEntry = { via?: NpmAuditVia[] };
export type NpmAuditVulnerabilities = Record<string, NpmAuditVulnerabilityEntry>;

export type AuditAllowlistRule = { advisoryUrl?: string; onlyVia?: string[] };
export type AuditAllowlist = Record<string, AuditAllowlistRule>;

export const DEPENDENCY_AUDIT_ALLOWLIST: AuditAllowlist = {
  mysql2: { advisoryUrl: "https://github.com/advisories/GHSA-3f6p-5ww8-9rcr" },
  prisma: { onlyVia: ["mysql2"] },
};

/** Returns a human-readable reason string per package that isn't fully covered by the allowlist — empty array means everything found is an already-reviewed, accepted exception. */
export function findUnexpectedVulnerabilities(
  vulnerabilities: NpmAuditVulnerabilities,
  allowlist: AuditAllowlist = DEPENDENCY_AUDIT_ALLOWLIST,
): string[] {
  const unexpected: string[] = [];

  for (const [name, entry] of Object.entries(vulnerabilities)) {
    const accepted = allowlist[name];
    if (!accepted) {
      unexpected.push(`${name}: not on the reviewed allowlist`);
      continue;
    }
    if (accepted.advisoryUrl) {
      const urls = (entry.via ?? []).map((v) => (typeof v === "object" ? v.url : null)).filter((v): v is string => Boolean(v));
      if (!urls.includes(accepted.advisoryUrl)) {
        unexpected.push(`${name}: advisory does not match the reviewed exception (found: ${urls.join(", ") || "none"})`);
      }
    }
    if (accepted.onlyVia) {
      const via = (entry.via ?? []).map((v) => (typeof v === "string" ? v : (v.name ?? "")));
      const extra = via.filter((v) => !accepted.onlyVia!.includes(v));
      if (extra.length > 0) {
        unexpected.push(`${name}: flagged via unexpected dependencies (${extra.join(", ")})`);
      }
    }
  }

  return unexpected;
}
