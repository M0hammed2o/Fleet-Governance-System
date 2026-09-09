import { z } from "zod";

export const backupDestinationTypeSchema = z.enum(["SFTP", "S3_COMPATIBLE"]);

export const upsertBackupDestinationSchema = z.object({
  type: backupDestinationTypeSchema,
  label: z.string().trim().min(1).max(120),
  hostOrEndpoint: z.string().trim().min(1).max(300),
  remotePath: z.string().trim().max(300).optional(),
  credentialReference: z.string().trim().max(300).optional(),
});

export const initiateBackupTransferSchema = z.object({
  exportRequestId: z.string().trim().min(1),
});

export const recordRestoreVerificationSchema = z.object({
  method: z.string().trim().min(1).max(120),
  notes: z.string().trim().max(2000).optional(),
});
