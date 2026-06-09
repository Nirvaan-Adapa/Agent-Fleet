import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import type { AgentConfig } from "./types.js";

const MEMORY_FILE = "memory.md";

/** Reads the durable memory for a workspace (empty string if none yet). */
export function loadMemory(workspace: string): string {
  const p = path.join(workspace, MEMORY_FILE);
  return fs.existsSync(p) ? fs.readFileSync(p, "utf-8").trim() : "";
}

/** Appends one durable fact about the user (persists across sessions). */
export function rememberFact(workspace: string, note: string): string {
  const text = note.trim();
  if (!text) return "Nothing to remember.";
  fs.mkdirSync(workspace, { recursive: true });
  fs.appendFileSync(path.join(workspace, MEMORY_FILE), `- ${text}\n`);
  return `Saved to long-term memory: "${text}"`;
}

const rememberTool: Anthropic.Tool = {
  name: "remember",
  description:
    "Save a durable fact about the user — a preference, goal, or detail worth recalling " +
    "in FUTURE sessions (e.g. 'prefers deep work in the mornings'). Use it when the user " +
    "shares something personal and lasting. Do not use it for one-off, in-conversation info.",
  input_schema: {
    type: "object",
    properties: { note: { type: "string", description: "The fact to remember, in one sentence." } },
    required: ["note"],
  },
};

/**
 * Composes long-term memory INTO an agent config (just like withMcp): it injects
 * what we already remember into the system prompt (continuity across sessions)
 * and adds a `remember` tool so the agent can save new facts. The core runtime
 * never needs to know memory exists — it just sees a richer prompt + one more tool.
 */
export function withMemory(config: AgentConfig, workspace: string): AgentConfig {
  const memory = loadMemory(workspace);
  const base = config.executeTool;
  return {
    ...config,
    systemPrompt: memory
      ? `${config.systemPrompt}\n\n## What you remember about this user (from past sessions):\n${memory}`
      : config.systemPrompt,
    tools: [...config.tools, rememberTool],
    executeTool: (name, input) =>
      name === "remember" ? rememberFact(workspace, input.note) : base(name, input),
  };
}
