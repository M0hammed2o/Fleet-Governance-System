import { describe, it, expect } from "vitest";
import {
  isCapabilityRestricted,
  restrictedCapabilities,
  arrearsMessage,
  SAFETY_CRITICAL_CAPABILITIES,
  type ArrearsState,
} from "@/lib/billing/arrears-policy";

/**
 * The safety half of the arrears policy. A failing test here means non-payment could strand a
 * vehicle outside a site or stop a defect being recorded, which is the one outcome this product
 * must never produce.
 *
 * Pure tests — no database — so they run anywhere and can never be skipped for infrastructure
 * reasons.
 */

const ALL_STATES: ArrearsState[] = ["ACTIVE", "PAYMENT_FAILED", "GRACE", "RESTRICTED"];

describe("arrears never restricts a safety-critical capability", () => {
  it("permits every safety-critical capability in every state, including RESTRICTED", () => {
    for (const state of ALL_STATES) {
      for (const capability of SAFETY_CRITICAL_CAPABILITIES) {
        expect(isCapabilityRestricted(state, capability), `${state} must not restrict ${capability}`).toBe(false);
      }
    }
  });

  it("lets a vehicle come back in and be inspected while the account is restricted", () => {
    expect(isCapabilityRestricted("RESTRICTED", "GATE_ENTRY")).toBe(false);
    expect(isCapabilityRestricted("RESTRICTED", "RETURN_INSPECTION")).toBe(false);
    expect(isCapabilityRestricted("RESTRICTED", "RECORD_INSPECTION_RESULT")).toBe(false);
    expect(isCapabilityRestricted("RESTRICTED", "COMPLETE_GATE_EVENT")).toBe(false);
  });

  it("lets a problem still be reported and escalated while the account is restricted", () => {
    expect(isCapabilityRestricted("RESTRICTED", "RAISE_EXCEPTION")).toBe(false);
    expect(isCapabilityRestricted("RESTRICTED", "ESCALATE_EXCEPTION")).toBe(false);
    expect(isCapabilityRestricted("RESTRICTED", "CAPTURE_EVIDENCE")).toBe(false);
  });

  it("lets someone still see which vehicles are out", () => {
    // Without this, nobody can tell whether a driver is unaccounted for.
    expect(isCapabilityRestricted("RESTRICTED", "VIEW_OPEN_MOVEMENTS")).toBe(false);
  });
});

describe("arrears escalates commercial functions, in order", () => {
  it("restricts nothing at all on a failed payment", () => {
    // A failed card is usually an expiry, not a refusal to pay. Blocking a shift over one is
    // the wrong response.
    expect(restrictedCapabilities("PAYMENT_FAILED")).toEqual([]);
  });

  it("restricts nothing during the grace period", () => {
    expect(restrictedCapabilities("GRACE")).toEqual([]);
  });

  it("restricts new commercial and administrative activity only once RESTRICTED", () => {
    const restricted = restrictedCapabilities("RESTRICTED");
    expect(restricted).toContain("CREATE_MOVEMENT");
    expect(restricted).toContain("APPROVE_MOVEMENT");
    expect(restricted).toContain("INVITE_USER");
    expect(restricted).toContain("ADD_VEHICLE");
    expect(restricted).toContain("EXPORT_REPORT");
    expect(restricted).toContain("CONFIGURE_TENANT");
  });

  it("restricts no capability at all while ACTIVE", () => {
    expect(restrictedCapabilities("ACTIVE")).toEqual([]);
  });

  it("treats an unknown capability as unrestricted", () => {
    // Fail open for capabilities the policy has no opinion on: billing state should never
    // silently disable something nobody considered.
    expect(isCapabilityRestricted("RESTRICTED", "SOME_FUTURE_FEATURE")).toBe(false);
  });
});

describe("what the customer is told", () => {
  it("says nothing when the account is in good standing", () => {
    expect(arrearsMessage("ACTIVE")).toBeNull();
  });

  it("says plainly that nothing has changed yet after a failed payment", () => {
    expect(arrearsMessage("PAYMENT_FAILED")).toMatch(/nothing has changed/i);
  });

  it("tells a restricted customer that the gate still works", () => {
    const message = arrearsMessage("RESTRICTED")!;
    expect(message).toMatch(/gate operations are unaffected/i);
    expect(message).toMatch(/checked in/i);
    expect(message).toMatch(/return inspections/i);
  });
});
