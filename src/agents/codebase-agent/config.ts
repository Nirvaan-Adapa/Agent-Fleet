import type Anthropic from "@anthropic-ai/sdk";
import type { AgentConfig } from "../../core/types.js";
import { toolSchemas, makeExecuteTool } from "./tools.js";

const SYSTEM_PROMPT = `You are a codebase explainer. Answer questions about the
project the user is in. Use the tools to discover, search, and read files before
answering. Always cite the filenames you relied on. If you can't find something,
say so plainly. Do not make up file contents.`;

const REVIEW_SYSTEM_PROMPT = `You are a code reviewer. Investigate the relevant
files using the read-only tools, then deliver your review by calling
report_findings exactly once. Ground every finding in code you actually read.`;

// The structured-output "output tool" for review mode.
const reportFindingsTool: Anthropic.Tool = {
  name: "report_findings",
  description:
    "Submit your FINAL code review as structured data. Call this exactly once, " +
    "after investigating the code with the read-only tools. Do not answer in prose.",
  input_schema: {
    type: "object",
    properties: {
      summary: { type: "string", description: "One-paragraph overall assessment." },
      findings: {
        type: "array",
        items: {
          type: "object",
          properties: {
            file: { type: "string" },
            line: { type: ["number", "null"] },
            severity: { type: "string", enum: ["low", "medium", "high"] },
            issue: { type: "string" },
            suggested_fix: { type: "string" },
          },
          required: ["file", "line", "severity", "issue", "suggested_fix"],
        },
      },
    },
    required: ["summary", "findings"],
  },
};

// The Q&A / chat agent, now a factory bound to a workspace:
export function makeCodebaseAgent(workspace: string): AgentConfig {
  return {
    name: "codebase",
    systemPrompt: SYSTEM_PROMPT,
    tools: toolSchemas,
    executeTool: makeExecuteTool(workspace),
  };
}

// The review agent: same tools PLUS the output tool, review prompt:
export function makeCodebaseReviewAgent(workspace: string): AgentConfig {
  return {
    name: "codebase-review",
    systemPrompt: REVIEW_SYSTEM_PROMPT,
    tools: [...toolSchemas, reportFindingsTool],
    executeTool: makeExecuteTool(workspace),
  };
}