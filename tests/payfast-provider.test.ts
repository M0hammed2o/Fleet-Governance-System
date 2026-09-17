import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import {
  payfastUrlEncode,
  payfastFormSignature,
  payfastItnSignature,
  payfastApiSignature,
  signaturesMatch,
  parseItnBody,
  itnField,
  randsToMinorUnits,
  type PayFastField,
} from "@/lib/billing/payfast/signature";
import {
  PayFastPaymentProvider,
  PayFastConfigurationError,
  PayFastServerConfirmationError,
  createPayFastProviderFromEnv,
  mapPayFastStatus,
} from "@/lib/billing/payfast/payfast-provider";

/**
 * Phase 4 — PayFast. These tests pin the adapter's own behaviour and the exact shape of each
 * signature string.
 *
 * What they do NOT prove: that PayFast accepts these signatures. The rules were derived from
 * PayFast's open-source implementations because the documentation site could not be read, and
 * no request has ever been sent to the sandbox. Live sandbox verification is an external
 * blocker (docs/pilot/PAYFAST_INTEGRATION_STATUS.md). A green run here means the adapter does
 * what we decided it should do, not that the provider agrees.
 */

const CONFIG = {
  merchantId: "10000100",
  merchantKey: "46f0cd694581a",
  passphrase: "test-passphrase",
  mode: "sandbox" as const,
  appOrigin: "https://fleet.example.test",
};

function provider(overrides: Partial<typeof CONFIG> = {}) {
  return new PayFastPaymentProvider({ ...CONFIG, ...overrides });
}

const md5 = (value: string) => crypto.createHash("md5").update(value).digest("hex");

describe("PayFast encoding", () => {
  it("encodes like PHP urlencode: '+' for space and uppercase escapes", () => {
    expect(payfastUrlEncode("Fleet governance")).toBe("Fleet+governance");
    expect(payfastUrlEncode("a/b")).toBe("a%2Fb");
    expect(payfastUrlEncode("R9 271.00")).toBe("R9+271.00");
    // encodeURIComponent leaves these alone; PHP does not.
    expect(payfastUrlEncode("it's (a) test!*")).toBe("it%27s+%28a%29+test%21%2A");
  });

  it("parses rand amounts to cents without floating point", () => {
    expect(randsToMinorUnits("9271.00")).toBe(927100);
    expect(randsToMinorUnits("0.01")).toBe(1);
    expect(randsToMinorUnits("1234.5")).toBe(123450);
    expect(randsToMinorUnits("100")).toBe(10000);
    expect(randsToMinorUnits("not-money")).toBeNull();
  });
});

describe("PayFast signatures — the three rules are different", () => {
  const fields: PayFastField[] = [
    ["merchant_id", "10000100"],
    ["merchant_key", "46f0cd694581a"],
    ["amount", "100.00"],
    ["item_name", "Fleet governance"],
  ];

  it("signs the payment form in submitted order with the passphrase appended last", () => {
    const expected = md5(
      "merchant_id=10000100&merchant_key=46f0cd694581a&amount=100.00&item_name=Fleet+governance&passphrase=test-passphrase",
    );
    expect(payfastFormSignature(fields, CONFIG.passphrase)).toBe(expected);
  });

  it("does not sort the form fields", () => {
    const reordered: PayFastField[] = [fields[2], fields[0], fields[1], fields[3]];
    expect(payfastFormSignature(reordered, CONFIG.passphrase)).not.toBe(
      payfastFormSignature(fields, CONFIG.passphrase),
    );
  });

  it("drops empty form fields and trims values", () => {
    const withBlanks: PayFastField[] = [...fields, ["custom_str2", "  "], ["custom_str1", " INV-1 "]];
    const expected = md5(
      "merchant_id=10000100&merchant_key=46f0cd694581a&amount=100.00&item_name=Fleet+governance&custom_str1=INV-1&passphrase=test-passphrase",
    );
    expect(payfastFormSignature(withBlanks, CONFIG.passphrase)).toBe(expected);
  });

  it("omits the passphrase pair entirely when there is no passphrase", () => {
    const expected = md5(
      "merchant_id=10000100&merchant_key=46f0cd694581a&amount=100.00&item_name=Fleet+governance",
    );
    expect(payfastFormSignature(fields, null)).toBe(expected);
  });

  it("signs an ITN in received order, without trimming, excluding the signature field", () => {
    const itn: PayFastField[] = [
      ["m_payment_id", "attempt-1"],
      ["pf_payment_id", "1089250"],
      ["payment_status", "COMPLETE"],
      ["amount_gross", "9271.00"],
      ["signature", "ignored"],
    ];
    const expected = md5(
      "m_payment_id=attempt-1&pf_payment_id=1089250&payment_status=COMPLETE&amount_gross=9271.00&passphrase=test-passphrase",
    );
    expect(payfastItnSignature(itn, CONFIG.passphrase)).toBe(expected);
  });

  it("sorts the API signature alphabetically and sorts the passphrase into position", () => {
    // "amount" < "merchant-id" < "passphrase" < "timestamp" < "version"
    const expected = md5(
      "amount=92710&merchant-id=10000100&passphrase=test-passphrase&timestamp=2026-09-17T12%3A00%3A00%2B0000&version=v1",
    );
    expect(
      payfastApiSignature(
        {
          "merchant-id": "10000100",
          version: "v1",
          timestamp: "2026-09-17T12:00:00+0000",
          amount: "92710",
        },
        CONFIG.passphrase,
      ),
    ).toBe(expected);
  });

  it("compares signatures without leaking length by early exit", () => {
    expect(signaturesMatch("abc123", "ABC123")).toBe(true);
    expect(signaturesMatch("abc123", "abc124")).toBe(false);
    expect(signaturesMatch("abc123", "abc12")).toBe(false);
  });
});

describe("PayFast ITN body parsing", () => {
  it("preserves field order, which the signature rule depends on", () => {
    const fields = parseItnBody("b=2&a=1&signature=xyz");
    expect(fields.map(([key]) => key)).toEqual(["b", "a", "signature"]);
    expect(itnField(fields, "a")).toBe("1");
    expect(itnField(fields, "missing")).toBeNull();
  });
});

describe("PayFast provider configuration", () => {
  it("refuses to construct without credentials", () => {
    expect(() => provider({ merchantId: "" })).toThrow(PayFastConfigurationError);
    expect(() => provider({ merchantKey: "  " })).toThrow(PayFastConfigurationError);
  });

  it("refuses live mode without a passphrase", () => {
    expect(() => provider({ mode: "live", passphrase: null })).toThrow(PayFastConfigurationError);
  });

  it("is not production capable in sandbox", () => {
    expect(provider().isProductionCapable).toBe(false);
    expect(provider({ mode: "live" }).isProductionCapable).toBe(true);
  });

  it("returns null from the environment factory when credentials are missing", () => {
    expect(createPayFastProviderFromEnv({} as NodeJS.ProcessEnv)).toBeNull();
    expect(
      createPayFastProviderFromEnv({ PAYFAST_MERCHANT_ID: "10000100" } as NodeJS.ProcessEnv),
    ).toBeNull();
  });

  it("refuses live mode outside a production app environment", () => {
    const built = createPayFastProviderFromEnv({
      PAYFAST_MERCHANT_ID: "10000100",
      PAYFAST_MERCHANT_KEY: "46f0cd694581a",
      PAYFAST_PASSPHRASE: "x",
      PAYFAST_MODE: "live",
      APP_ENV: "staging",
    } as NodeJS.ProcessEnv);
    expect(built).toBeNull();
  });

  it("builds a sandbox provider from the environment", () => {
    const built = createPayFastProviderFromEnv({
      PAYFAST_MERCHANT_ID: "10000100",
      PAYFAST_MERCHANT_KEY: "46f0cd694581a",
      PAYFAST_MODE: "sandbox",
      APP_URL: "https://fleet.example.test",
    } as NodeJS.ProcessEnv);
    expect(built?.isProductionCapable).toBe(false);
  });
});

describe("PayFast checkout", () => {
  it("posts the exact invoice amount, in rands, to the sandbox host", async () => {
    const session = await provider().createCheckoutSession({
      idempotencyKey: "attempt-1",
      invoiceId: "invoice-1",
      amountMinorUnits: 927_100,
      currency: "ZAR",
      description: "GenBridge Fleet Governance — September 2026",
      returnUrl: "https://fleet.example.test/admin/billing",
    });

    expect(session.provider).toBe("payfast");
    expect(session.providerReference).toBe("attempt-1");
    expect(session.checkoutUrl).toContain("https://sandbox.payfast.co.za/eng/process");
    expect(session.checkoutUrl).toContain("amount=9271.00");
    // Nothing has been paid yet, and the adapter says so.
    expect(session.status).toBe("PENDING");
  });

  it("signs exactly the fields it posts, in the same order", () => {
    const { fields } = provider().buildCheckoutFields({
      idempotencyKey: "attempt-1",
      invoiceId: "invoice-1",
      amountMinorUnits: 100_00,
      currency: "ZAR",
      description: "Monthly subscription",
      returnUrl: "https://fleet.example.test/admin/billing",
    });
    const signature = fields.find(([key]) => key === "signature")?.[1];
    const signed = fields.filter(([key]) => key !== "signature");
    expect(signature).toBe(payfastFormSignature(signed, CONFIG.passphrase));
    // m_payment_id is our reference, which the ITN echoes back for matching.
    expect(itnField(fields, "m_payment_id")).toBe("attempt-1");
    expect(itnField(fields, "notify_url")).toBe("https://fleet.example.test/api/billing/payfast/itn");
  });
});

describe("PayFast ITN verification", () => {
  function signedItn(overrides: Record<string, string> = {}, passphrase = CONFIG.passphrase) {
    const base: PayFastField[] = [
      ["m_payment_id", overrides.m_payment_id ?? "attempt-1"],
      ["pf_payment_id", overrides.pf_payment_id ?? "1089250"],
      ["payment_status", overrides.payment_status ?? "COMPLETE"],
      ["amount_gross", overrides.amount_gross ?? "9271.00"],
      ["merchant_id", overrides.merchant_id ?? CONFIG.merchantId],
    ];
    const signature = payfastItnSignature(base, passphrase);
    return [...base, ["signature", signature] as PayFastField]
      .map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(value)}`)
      .join("&");
  }

  it("accepts a correctly signed notification for this merchant", () => {
    expect(provider().validateWebhookAuthenticity(signedItn())).toBe(true);
  });

  it("rejects a tampered amount", () => {
    const body = signedItn().replace("9271.00", "1.00");
    expect(provider().validateWebhookAuthenticity(body)).toBe(false);
  });

  it("rejects a notification signed with a different passphrase", () => {
    expect(provider().validateWebhookAuthenticity(signedItn({}, "someone-elses"))).toBe(false);
  });

  it("rejects a notification with no signature at all", () => {
    expect(provider().validateWebhookAuthenticity("m_payment_id=attempt-1")).toBe(false);
  });

  it("rejects a correctly signed notification for another merchant account", () => {
    const other = new PayFastPaymentProvider({ ...CONFIG, merchantId: "99999999" });
    expect(other.validateWebhookAuthenticity(signedItn())).toBe(false);
  });

  it("parses the event with the amount in minor units and the reference we can match", () => {
    const event = provider().parseWebhookEvent(signedItn());
    expect(event).toMatchObject({
      provider: "payfast",
      externalEventId: "1089250",
      providerReference: "attempt-1",
      status: "SUCCESSFUL",
      amountMinorUnits: 927_100,
      currency: "ZAR",
    });
  });

  it("treats every status other than COMPLETE as non-success", () => {
    expect(mapPayFastStatus("COMPLETE")).toBe("SUCCESSFUL");
    expect(mapPayFastStatus("complete")).toBe("SUCCESSFUL");
    expect(mapPayFastStatus("FAILED")).toBe("FAILED");
    expect(mapPayFastStatus("CANCELLED")).toBe("FAILED");
    // The full enum could not be confirmed, so anything unrecognised is PENDING — never
    // SUCCESSFUL. An unknown status can therefore never mark an invoice paid.
    expect(mapPayFastStatus("SOMETHING_NEW")).toBe("PENDING");
    expect(mapPayFastStatus(null)).toBe("PENDING");
  });
});

describe("PayFast server confirmation fails closed", () => {
  const body = "m_payment_id=attempt-1&pf_payment_id=1&signature=x";

  it("accepts only the literal VALID response", async () => {
    const fetchImpl = (async () => new Response("VALID\n", { status: 200 })) as unknown as typeof fetch;
    await expect(provider().confirmWithPayFast(body, fetchImpl)).resolves.toBe(true);
  });

  it("rejects an INVALID response", async () => {
    const fetchImpl = (async () => new Response("INVALID", { status: 200 })) as unknown as typeof fetch;
    await expect(provider().confirmWithPayFast(body, fetchImpl)).rejects.toBeInstanceOf(
      PayFastServerConfirmationError,
    );
  });

  it("treats a network failure as unconfirmed, never as confirmed", async () => {
    const fetchImpl = (async () => {
      throw new Error("connection reset");
    }) as unknown as typeof fetch;
    await expect(provider().confirmWithPayFast(body, fetchImpl)).rejects.toBeInstanceOf(
      PayFastServerConfirmationError,
    );
  });

  it("treats a non-200 as unconfirmed", async () => {
    const fetchImpl = (async () => new Response("", { status: 502 })) as unknown as typeof fetch;
    await expect(provider().confirmWithPayFast(body, fetchImpl)).rejects.toBeInstanceOf(
      PayFastServerConfirmationError,
    );
  });

  it("never posts the passphrase or the signature back to PayFast", async () => {
    let seenBody = "";
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seenBody = String(init.body);
      return new Response("VALID", { status: 200 });
    }) as unknown as typeof fetch;
    await provider().confirmWithPayFast("a=1&signature=abc", fetchImpl);
    expect(seenBody).toBe("a=1");
    expect(seenBody).not.toContain(CONFIG.passphrase);
  });
});

describe("PayFast tokenized charging", () => {
  it("sends the exact amount in cents and signs the headers it sends", async () => {
    let seenHeaders: Record<string, string> = {};
    let seenBody = "";
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      seenHeaders = init.headers as Record<string, string>;
      seenBody = String(init.body);
      return new Response("{\"code\":200}", { status: 200 });
    }) as unknown as typeof fetch;

    const result = await provider().chargeTokenizedAmount({
      token: "token-1",
      amountMinorUnits: 927_100,
      itemName: "September 2026",
      timestamp: "2026-09-17T12:00:00+0000",
      fetchImpl,
    });

    expect(seenBody).toContain("amount=927100");
    expect(seenHeaders["merchant-id"]).toBe(CONFIG.merchantId);
    expect(seenHeaders.signature).toBe(
      payfastApiSignature(
        {
          "merchant-id": CONFIG.merchantId,
          version: "v1",
          timestamp: "2026-09-17T12:00:00+0000",
          amount: "927100",
          item_name: "September 2026",
        },
        CONFIG.passphrase,
      ),
    );
    // Accepted for processing is not the same as paid — the ITN decides that.
    expect(result.accepted).toBe(true);
  });

  it("refuses to charge without a passphrase", async () => {
    await expect(
      provider({ passphrase: null }).chargeTokenizedAmount({
        token: "token-1",
        amountMinorUnits: 100,
        itemName: "x",
      }),
    ).rejects.toBeInstanceOf(PayFastConfigurationError);
  });
});

describe("PayFast refuses to fabricate what it cannot do", () => {
  it("does not poll payment status", async () => {
    await expect(provider().getPaymentStatus()).rejects.toThrow(/not configured for production use/i);
  });

  it("does not create fixed subscriptions, because the monthly amount varies", async () => {
    await expect(provider().upsertSubscription()).rejects.toThrow(/amounts vary monthly/i);
  });

  it("reports refunds as unsupported rather than pretending", async () => {
    expect(await provider().refund()).toBeNull();
    expect(provider().capabilities.refunds).toBe(false);
  });
});
