import { z } from "zod";

export const queueDocumentExtractionSchema = z.object({
  mediaAssetId: z.string().trim().min(1, "mediaAssetId is required").max(200),
});

const fieldDecisionSchema = z.object({
  decision: z.enum(["CONFIRM", "CORRECT", "IGNORE"]),
  value: z.string().trim().max(500).optional(),
});

export const reviewDocumentExtractionSchema = z.object({
  decisions: z.record(z.string(), fieldDecisionSchema),
});

export const documentExtractionStatusSchema = z.enum(["QUEUED", "PROCESSING", "EXTRACTED", "NEEDS_REVIEW", "CONFIRMED", "FAILED", "UNSUPPORTED"]);
