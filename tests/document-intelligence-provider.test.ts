import { afterEach, describe, expect, it } from "vitest";
import {
  getDefaultDocumentIntelligenceProvider,
  SyntheticDocumentIntelligenceProvider,
  NoOpDocumentIntelligenceProvider,
} from "@/lib/documents/document-intelligence-provider";

const originalAppEnvironment = process.env.APP_ENV;
const originalProviderEnv = process.env.DOCUMENT_INTELLIGENCE_PROVIDER;
afterEach(() => {
  if (originalAppEnvironment === undefined) delete process.env.APP_ENV;
  else process.env.APP_ENV = originalAppEnvironment;
  if (originalProviderEnv === undefined) delete process.env.DOCUMENT_INTELLIGENCE_PROVIDER;
  else process.env.DOCUMENT_INTELLIGENCE_PROVIDER = originalProviderEnv;
});

describe("getDefaultDocumentIntelligenceProvider — fails closed in production (WS5)", () => {
  it("returns the synthetic adapter outside production with no provider configured", () => {
    process.env.APP_ENV = "development";
    delete process.env.DOCUMENT_INTELLIGENCE_PROVIDER;
    expect(getDefaultDocumentIntelligenceProvider()).toBeInstanceOf(SyntheticDocumentIntelligenceProvider);
  });

  it("never returns the fabricating synthetic adapter in production, even with no provider configured", () => {
    process.env.APP_ENV = "production";
    delete process.env.DOCUMENT_INTELLIGENCE_PROVIDER;
    expect(getDefaultDocumentIntelligenceProvider()).toBeInstanceOf(NoOpDocumentIntelligenceProvider);
  });

  it("an unrecognised DOCUMENT_INTELLIGENCE_PROVIDER value never silently falls back to the fabricating synthetic adapter", () => {
    process.env.APP_ENV = "development";
    process.env.DOCUMENT_INTELLIGENCE_PROVIDER = "some-future-real-vendor";
    expect(getDefaultDocumentIntelligenceProvider()).toBeInstanceOf(NoOpDocumentIntelligenceProvider);
  });
});
