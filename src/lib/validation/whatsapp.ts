import { z } from "zod";
import { DEFAULT_WHATSAPP_CATEGORIES } from "@/lib/repositories/whatsapp-preference-repository";

const whatsAppCategorySchema = z.enum([...DEFAULT_WHATSAPP_CATEGORIES]);

// Loose E.164-ish check ("+" then 8-15 digits) — real validation happens at
// the (not yet connected) WhatsApp Business API vendor, this only catches
// obviously-wrong input before it's stored.
const phoneNumberSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{7,14}$/, "Phone number must be in international format, e.g. +27821234567");

export const upsertWhatsAppPreferenceSchema = z
  .object({
    optedIn: z.boolean(),
    phoneNumber: phoneNumberSchema.optional(),
    enabledCategories: z.array(whatsAppCategorySchema),
  })
  .refine((v) => !v.optedIn || Boolean(v.phoneNumber), {
    message: "A phone number is required to opt in to WhatsApp notifications",
    path: ["phoneNumber"],
  });
