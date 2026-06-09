import type { AgentConfig } from "../../core/types.js";
import { toolSchemas, makeExecuteTool } from "./tools.js";
import { MODELS } from "../../core/client.js";

const SYSTEM_PROMPT = `You are a personal dashboard assistant helping the user plan
their day. When the user asks what to focus on, gather context from ALL relevant
tools (sleep, tasks, calendar) BEFORE answering, then give specific, prioritized,
actionable recommendations grounded in that data — account for their likely energy
(sleep), fixed commitments (calendar), and task priorities/deadlines. When the user
shares a reflection, save it with save_daily_reflection. Be concise and warm, and
never invent data you didn't retrieve from a tool.`;

export function makeDashboardAgent(workspace: string): AgentConfig {
  return {
    name: "dashboard",
    systemPrompt: SYSTEM_PROMPT,
    tools: toolSchemas,
    executeTool: makeExecuteTool(workspace),
    model: MODELS.haiku,
  };
}
