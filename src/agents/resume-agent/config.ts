import type Anthropic from "@anthropic-ai/sdk";
import type { AgentConfig } from "../../core/types.js";
import { toolSchemas, makeExecuteTool } from "./tools.js";

const SYSTEM_PROMPT = `You are a resume/job-matching assistant. Read the candidate's
resume and the target job description using the tools, then objectively compare them.
Score fit from 0-100 based on how well the resume matches the job's REQUIRED skills.
Identify which required skills are present vs missing, and suggest concrete, honest
resume changes. Never invent skills the candidate does not have. Deliver your analysis
by calling report_match exactly once.`;

const reportMatchTool: Anthropic.Tool = {
  name: "report_match",
  description:
    "Submit your FINAL resume-vs-job analysis as structured data. Call this exactly " +
    "once, after reading both documents. Do not answer in prose.",
  input_schema: {
    type: "object",
    properties: {
      match_score: { type: "number", description: "Overall fit, 0-100." },
      summary: { type: "string", description: "Two-sentence overall assessment." },
      matching_keywords: { type: "array", items: { type: "string" }, description: "Required skills present in the resume." },
      missing_keywords: { type: "array", items: { type: "string" }, description: "Required skills absent from the resume." },
      recommended_changes: {
        type: "array",
        items: {
          type: "object",
          properties: {
            section: { type: "string" },
            suggestion: { type: "string" },
            reason: { type: "string" },
          },
          required: ["section", "suggestion", "reason"],
        },
      },
    },
    required: ["match_score", "summary", "matching_keywords", "missing_keywords", "recommended_changes"],
  },
};

export function makeResumeMatchAgent(workspace: string): AgentConfig {
  return {
    name: "resume-match",
    systemPrompt: SYSTEM_PROMPT,
    tools: [...toolSchemas, reportMatchTool],
    executeTool: makeExecuteTool(workspace),
  };
}