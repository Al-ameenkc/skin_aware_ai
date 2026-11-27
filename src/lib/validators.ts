import { z } from "zod";

export const analyzeSchema = z
  .object({
    imageBase64: z.string().min(1).optional(),
    imageUrl: z.url().optional(),
    /** Optional caption / what the user wants from the analysis */
    userNotes: z.string().max(800).optional(),
    /** Append this photo exchange to an existing chat thread */
    conversationId: z.string().uuid().optional(),
    profileContext: z
      .object({
        skinType: z.string().optional(),
        sensitivity: z.string().optional(),
        goals: z.array(z.string()).default([]),
      })
      .optional(),
  })
  .refine((value) => !!value.imageBase64 || !!value.imageUrl, {
    message: "Provide imageBase64 or imageUrl",
    path: ["imageBase64"],
  });

export const chatSchema = z.object({
  message: z.string().min(3).max(1200),
  analysisId: z.string().uuid().optional(),
  conversationId: z.string().uuid().optional(),
});

const recommendationSetSchema = z.object({
  morning: z.array(z.string()).default([]),
  evening: z.array(z.string()).default([]),
  caution: z.array(z.string()).default([]),
});

export const skinResponseSchema = z.object({
  is_skin: z.boolean(),
  body_area: z.string().min(2),
  summary: z.string().min(20),
  conditions: z
    .array(
      z.object({
        condition: z.string().min(2),
        confidence: z.number().min(0).max(1),
        severity: z.enum(["low", "moderate", "high"]),
        notes: z.string().min(5),
      }),
    )
    .default([]),
  recommendations: recommendationSetSchema.default({
    morning: [],
    evening: [],
    caution: [],
  }),
});

export const profilePatchSchema = z.object({
  skinType: z.enum(["dry", "oily", "combination", "normal"]).optional(),
  sensitivity: z.enum(["low", "moderate", "high"]).optional(),
  goals: z.array(z.string()).optional(),
});
