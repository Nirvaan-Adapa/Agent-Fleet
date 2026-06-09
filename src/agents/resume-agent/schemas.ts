import { z } from "zod";

export const matchSchema = z.object({
  // ⬇️ YOUR CODE:
    match_score: z.number().min(0).max(100),
    summary: z.string(),
    matching_keywords: z.array(z.string()),
    missing_keywords: z.array(z.string()),
    recommended_changes: z.array(z.object({ section: z.string(), suggestion: z.string(), reason: z.string() }))
});

export type Match = z.infer<typeof matchSchema>;