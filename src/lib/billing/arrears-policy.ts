/**
 * What a company can still do when it has not paid.
 *
 * This file exists because the answer is a safety decision, not a commercial one. GenBridge sits
 * in the gate of a working yard: a vehicle that cannot be checked back in is a vehicle stranded
 * outside the site, and a return inspection that cannot be recorded is a defect nobody finds.
 * Non-payment must never produce either.
 *
 * So the rule is: **restrict the commercial and administrative surface first, and never restrict
 * the safety-critical one.** The lists below are data rather than scattered `if` statements
 * precisely so that changing them is a deliberate act with a diff to review.
 *
 * Pure — no database, no environment, no I/O. The subscription repository maps a stored
 * subscription status onto these states; this module only says what each state means.
 */

/**
 * The arrears ladder. Each step is a commercial escalation, and none of them touches the gate.
 *
 *  - ACTIVE          paid, or not yet due.
 *  - PAYMENT_FAILED  a charge was attempted and did not succeed. Nothing is restricted yet:
 *                    a failed card is usually an expiry, not a refusal to pay.
 *  - GRACE           an invoice is overdue and the grace period is running. Warned, in the
 *                    product and by email; still fully functional.
 *  - RESTRICTED      the grace period elapsed with the invoice still unpaid. Commercial and
 *                    administrative functions are withdrawn. Gate operations are not.
 */
export type ArrearsState = "ACTIVE" | "PAYMENT_FAILED" | "GRACE" | "RESTRICTED";

/**
 * The capabilities the arrears policy is allowed to have an opinion about. Anything not listed
 * here is unaffected by billing state, which is the safe default.
 */
export type RestrictableCapability =
  | "CREATE_MOVEMENT"
  | "APPROVE_MOVEMENT"
  | "INVITE_USER"
  | "ADD_VEHICLE"
  | "EXPORT_REPORT"
  | "CONFIGURE_TENANT";

/**
 * Never restricted, in any state, for any reason.
 *
 * Every entry is here because withdrawing it could leave a person or a vehicle in a worse
 * physical position than before. They are not conveniences.
 */
export const SAFETY_CRITICAL_CAPABILITIES = [
  /** A vehicle that is outside must always be able to come back in. */
  "GATE_ENTRY",
  /** The check that finds the damage, the missing load, the bald tyre. */
  "RETURN_INSPECTION",
  /** Recording what was found — a defect that cannot be written down did not happen. */
  "RECORD_INSPECTION_RESULT",
  /** Raising and escalating a problem, including the wrong-driver report. */
  "RAISE_EXCEPTION",
  "ESCALATE_EXCEPTION",
  /** Photos and video that support the above. */
  "CAPTURE_EVIDENCE",
  /** Closing out a gate event so the record is complete and the vehicle is accounted for. */
  "COMPLETE_GATE_EVENT",
  /** Reading who and what is currently out — needed to know whether anyone is unaccounted for. */
  "VIEW_OPEN_MOVEMENTS",
] as const;

export type SafetyCriticalCapability = (typeof SAFETY_CRITICAL_CAPABILITIES)[number];

const SAFETY_CRITICAL = new Set<string>(SAFETY_CRITICAL_CAPABILITIES);

/**
 * What each state withdraws. Note that only RESTRICTED withdraws anything at all: a failed
 * payment and a running grace period are warnings, not penalties. Being told about a problem is
 * how it gets fixed; being blocked mid-shift is how a customer loses a day's work over a card
 * that expired.
 */
const RESTRICTED_BY_STATE: Record<ArrearsState, readonly RestrictableCapability[]> = {
  ACTIVE: [],
  PAYMENT_FAILED: [],
  GRACE: [],
  RESTRICTED: [
    // New commercial activity stops: the platform is not extending more service on credit.
    "CREATE_MOVEMENT",
    "APPROVE_MOVEMENT",
    // Growing the billable footprint while not paying for the current one stops too.
    "INVITE_USER",
    "ADD_VEHICLE",
    // Bulk extraction and reconfiguration wait until the account is settled.
    "EXPORT_REPORT",
    "CONFIGURE_TENANT",
  ],
};

/**
 * Is this capability withdrawn in this state?
 *
 * A safety-critical capability answers false for every state, unconditionally — the check is
 * made here rather than trusting each state's list to stay correct.
 */
export function isCapabilityRestricted(
  state: ArrearsState,
  capability: RestrictableCapability | SafetyCriticalCapability | string,
): boolean {
  if (SAFETY_CRITICAL.has(capability)) return false;
  return (RESTRICTED_BY_STATE[state] as readonly string[]).includes(capability);
}

/** Everything withdrawn in this state, for a settings screen or an API response. */
export function restrictedCapabilities(state: ArrearsState): readonly RestrictableCapability[] {
  return RESTRICTED_BY_STATE[state];
}

/**
 * What the customer is told. Written for the person reading it at 6am at a gate, not for a
 * finance mailbox — and it always says what still works, because the first question is "can my
 * trucks still come back in?".
 */
export function arrearsMessage(state: ArrearsState): string | null {
  switch (state) {
    case "PAYMENT_FAILED":
      return "We could not process your last payment. Nothing has changed on your account yet — please update your payment details.";
    case "GRACE":
      return "An invoice is overdue. Your account still works normally, but commercial functions will be limited if it is not settled.";
    case "RESTRICTED":
      return "Your account is limited because an invoice is unpaid. Gate operations are unaffected: vehicles can still be checked in, return inspections can still be done, and problems can still be reported. New movements, approvals, exports and configuration changes are paused until the invoice is settled.";
    default:
      return null;
  }
}
