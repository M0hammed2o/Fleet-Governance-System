import { describe, it, expect } from "vitest";
import { findUnexpectedVulnerabilities, DEPENDENCY_AUDIT_ALLOWLIST } from "@/lib/security/dependency-audit-allowlist";

describe("dependency audit allowlist (release gate)", () => {
  it("accepts exactly the reviewed mysql2-via-prisma exception (real npm audit --json shape)", () => {
    const vulnerabilities = {
      mysql2: {
        via: [
          {
            source: 1153173,
            name: "mysql2",
            title: "MySQL2: Auth Plugin Downgrade to mysql_clear_password Leaks Plaintext Credentials",
            url: "https://github.com/advisories/GHSA-3f6p-5ww8-9rcr",
            severity: "high",
          },
        ],
      },
      prisma: { via: ["mysql2"] },
    };
    expect(findUnexpectedVulnerabilities(vulnerabilities)).toEqual([]);
  });

  it("rejects a package not on the allowlist at all — a genuinely new vulnerability must still fail the gate", () => {
    const vulnerabilities = {
      "left-pad": { via: [{ url: "https://github.com/advisories/GHSA-fake-0000" }] },
    };
    const unexpected = findUnexpectedVulnerabilities(vulnerabilities);
    expect(unexpected).toHaveLength(1);
    expect(unexpected[0]).toContain("left-pad");
  });

  it("rejects mysql2 flagged under a different advisory than the reviewed one", () => {
    const vulnerabilities = {
      mysql2: { via: [{ url: "https://github.com/advisories/GHSA-different-advisory" }] },
    };
    const unexpected = findUnexpectedVulnerabilities(vulnerabilities);
    expect(unexpected).toHaveLength(1);
    expect(unexpected[0]).toContain("mysql2");
  });

  it("rejects prisma flagged via a dependency other than mysql2", () => {
    const vulnerabilities = {
      prisma: { via: ["some-other-vulnerable-package"] },
    };
    const unexpected = findUnexpectedVulnerabilities(vulnerabilities);
    expect(unexpected).toHaveLength(1);
    expect(unexpected[0]).toContain("prisma");
  });

  it("accepts an empty vulnerability report (the state once Prisma ships a fix)", () => {
    expect(findUnexpectedVulnerabilities({})).toEqual([]);
  });

  it("the real allowlist module export used by the script is exactly the two reviewed entries", () => {
    expect(Object.keys(DEPENDENCY_AUDIT_ALLOWLIST).sort()).toEqual(["mysql2", "prisma"]);
  });
});
