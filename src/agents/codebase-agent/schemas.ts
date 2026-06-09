import { z } from "zod";

// A single code-review finding.
export const findingSchema = z.object({
  file: z.string(),
  line: z.number().nullable(),
  severity: z.enum(["low", "medium", "high"]),
  issue: z.string(),
  suggested_fix: z.string(),
});

// The full review: a summary string + an array of findings.
export const reviewSchema = z.object({
  summary: z.string(),
  findings: z.array(findingSchema),
});

// Derives the TypeScript type FROM the schema — one source of truth.
export type Review = z.infer<typeof reviewSchema>;
