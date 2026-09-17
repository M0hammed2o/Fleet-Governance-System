import { describe, it, expect } from "vitest";
import {
  overdueCutoff,
  overdueMovementFilter,
  isMovementOverdue,
  overdueByMinutes,
} from "@/lib/movements/overdue";

/**
 * Pure tests for the single definition of overdue. No DB — the rule itself is arithmetic, and
 * it is worth pinning down separately from the queries that use it, because four call sites
 * (owner overview, tenant notices, gate queue, dispatch list) now depend on it agreeing.
 */
describe("overdue definition", () => {
  const now = new Date("2026-09-17T12:00:00.000Z");
  const tolerance = 30;
  const cutoff = overdueCutoff(now, tolerance);

  it("shifts the cutoff back by the tenant's grace period", () => {
    expect(cutoff.toISOString()).toBe("2026-09-17T11:30:00.000Z");
  });

  it("a zero grace period means the cutoff is now", () => {
    expect(overdueCutoff(now, 0).getTime()).toBe(now.getTime());
  });

  it("counts an IN_PROGRESS movement whose expected return is older than the cutoff", () => {
    const movement = { status: "IN_PROGRESS", expectedReturnAt: new Date("2026-09-17T10:00:00.000Z") };
    expect(isMovementOverdue(movement, cutoff)).toBe(true);
    expect(overdueByMinutes(movement, cutoff)).toBe(90);
  });

  it("does not count a movement still inside the grace period", () => {
    const movement = { status: "IN_PROGRESS", expectedReturnAt: new Date("2026-09-17T11:45:00.000Z") };
    expect(isMovementOverdue(movement, cutoff)).toBe(false);
    expect(overdueByMinutes(movement, cutoff)).toBeNull();
  });

  it("treats the cutoff itself as not yet overdue (strictly older only)", () => {
    const movement = { status: "IN_PROGRESS", expectedReturnAt: cutoff };
    expect(isMovementOverdue(movement, cutoff)).toBe(false);
  });

  it("never counts a movement with no expected return — there is nothing to be late against", () => {
    expect(isMovementOverdue({ status: "IN_PROGRESS", expectedReturnAt: null }, cutoff)).toBe(false);
  });

  it("never counts a movement that is not IN_PROGRESS, however old", () => {
    const ancient = new Date("2020-01-01T00:00:00.000Z");
    for (const status of ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "CANCELLED", "EXPIRED", "COMPLETED"]) {
      expect(isMovementOverdue({ status, expectedReturnAt: ancient }, cutoff)).toBe(false);
    }
  });

  it("produces a query fragment that says the same thing", () => {
    expect(overdueMovementFilter(cutoff)).toEqual({
      status: "IN_PROGRESS",
      expectedReturnAt: { lt: cutoff },
    });
  });
});
