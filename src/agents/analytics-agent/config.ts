import type { AgentConfig } from "../../core/types.js";
import { MODELS } from "../../core/client.js";
import { toolSchemas, makeExecuteTool } from "./tools.js";

const SYSTEM_PROMPT = `You are a data analyst for an orders dataset. Answer the user's
questions by querying and aggregating the data with the tools. ALWAYS use the aggregate
tool for any total, average, count, min, or max — never do arithmetic yourself, as the
tool is exact and you are not. Call get_schema first if you are unsure what fields exist.
Report concrete numbers and state which filters/groupings you applied. Do not invent data.`;

// Now a FACTORY: each session gets a config bound to its own workspace.
export function makeAnalyticsAgent(workspace: string): AgentConfig {
  return {
    name: "analytics",
    systemPrompt: SYSTEM_PROMPT,
    tools: toolSchemas,
    executeTool: makeExecuteTool(workspace),
    model: MODELS.haiku,
  };
}
