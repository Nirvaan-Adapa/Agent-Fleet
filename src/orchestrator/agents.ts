import fs from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { ChatSession } from "../core/session.js";
import { runStructured } from "../core/structured.js";
import { withMemory } from "../core/memory.js";
import { makeCodebaseAgent } from "../agents/codebase-agent/config.js";
import { makeAnalyticsAgent } from "../agents/analytics-agent/config.js";
import { makeDashboardAgent } from "../agents/dashboard-agent/config.js";
import { makeSupportAgent } from "../agents/support-agent/config.js";
import { makeResumeMatchAgent } from "../agents/resume-agent/config.js";
import { matchSchema } from "../agents/resume-agent/schemas.js";

// Anything the orchestrator routes to must expose ask(message). ChatSession does.
export interface AgentHandler {
  ask(message: string): Promise<string>;
  // Optional streaming — ChatSession implements it; one-shot handlers fall back to ask().
  askStream?(message: string, onText: (delta: string) => void): Promise<string>;
  // Optional — only stateful handlers (ChatSession) implement these for persistence.
  getHistory?(): Anthropic.MessageParam[];
  restore?(messages: Anthropic.MessageParam[]): void;
}

export interface RoutableAgent {
  description: string;
  // Creates a FRESH handler bound to the session's workspace.
  createHandler(workspace: string): AgentHandler;
}

export const ROUTABLE: Record<string, RoutableAgent> = {
  codebase: {
    description:
      "Questions about a code project — where something is implemented, how code works, code review.",
    createHandler: (ws) => new ChatSession(withMemory(makeCodebaseAgent(ws), ws)),
  },
  analytics: {
    description:
      "Questions about the orders dataset — totals, averages, counts, trends, per-product/customer stats.",
    createHandler: (ws) => new ChatSession(withMemory(makeAnalyticsAgent(ws), ws)),
  },
  dashboard: {
    description:
      "Personal planning — what to focus on today, sleep/tasks/calendar, saving a daily reflection.",
    createHandler: (ws) => new ChatSession(withMemory(makeDashboardAgent(ws), ws)),
  },
  support: {
    description: "Customer support — refunds, order problems, account/identity verification.",
    createHandler: (ws) => new ChatSession(makeSupportAgent(ws)),
  },
  resume: {
    description: "Matching a resume against a job description, or resume feedback.",
    createHandler: (ws) => ({
      async ask(message: string): Promise<string> {
        // Explicit filenames in the message win; otherwise AUTO-DETECT from the
        // session's uploaded/pasted files so the user never has to type paths.
        const explicit = message.match(/[\w./\\-]+\.(?:txt|md|json|pdf|docx)/gi) ?? [];
        const files = fs.existsSync(ws)
          ? fs.readdirSync(ws).filter((f) => !f.endsWith(".jsonl"))
          : [];
        const lc = (s: string) => s.toLowerCase();

        const resumePath =
          explicit[0] ?? files.find((f) => lc(f).includes("resume") || lc(f).includes("cv"));
        const jobPath =
          explicit[1] ??
          files.find(
            (f) => lc(f).includes("job") || lc(f).includes("jd") || lc(f).includes("description")
          );

        if (!resumePath || !jobPath) {
          const list = files.length ? files.join(", ") : "(nothing uploaded yet)";
          return (
            "I need both a resume and a job description. " +
            `Your workspace currently has: ${list}. ` +
            "Upload a resume (PDF or text) and paste/upload a job description, then ask me to match again."
          );
        }

        const result = await runStructured(makeResumeMatchAgent(ws), {
          outputToolName: "report_match",
          schema: matchSchema,
          userInput:
            `Read the resume at "${resumePath}" and the job description at "${jobPath}", ` +
            `compare them, then call report_match with your analysis.`,
        });
        return JSON.stringify(result, null, 2);
      },
    }),
  },
};
