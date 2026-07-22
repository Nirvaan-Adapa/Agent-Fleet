import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { resolveDataFile } from "../../core/workspace.js";

// READ tools — resolved fresh on EVERY call: if the user uploaded their own
// sleep.json / tasks.json / calendar.json into the session workspace, that
// wins; otherwise we fall back to the bundled samples in data/. Reading
// per-call (not at agent creation) means an upload mid-session is picked up
// immediately, even though the session caches its agent handler.
function readData(workspace: string, filename: string): string {
  const file = resolveDataFile(workspace, filename, "data", filename);
  return fs.readFileSync(file, "utf-8");
}

const noInput = { type: "object" as const, properties: {}, required: [] as string[] };

export const toolSchemas: Anthropic.Tool[] = [
  {
    name: "get_sleep_data",
    description:
      "Returns the user's recent sleep data (last night + weekly average vs target). " +
      "Use this to gauge the user's likely energy level when planning their day. " +
      "Reads the user's uploaded sleep.json if present, else sample data.",
    input_schema: noInput,
  },
  {
    name: "get_tasks",
    description:
      "Returns the user's current to-do list with priority and due date for each task. " +
      "Reads the user's uploaded tasks.json if present, else sample data.",
    input_schema: noInput,
  },
  {
    name: "get_calendar",
    description:
      "Returns today's calendar events with times and durations. " +
      "Reads the user's uploaded calendar.json if present, else sample data.",
    input_schema: noInput,
  },
  {
    name: "save_daily_reflection",
    description:
      "Saves a short daily reflection the user shares. Use ONLY when the user explicitly " +
      "wants to record a reflection. Input is the reflection text only.",
    input_schema: {
      type: "object",
      properties: { reflection: { type: "string", description: "The user's reflection text to save." } },
      required: ["reflection"],
    },
  },
];

// Per-session executor: reads resolve against this session's workspace, and
// the WRITE tool saves into it.
export function makeExecuteTool(workspace: string): (name: string, input: any) => string {
  function saveDailyReflection(reflection: string): string {
    if (!reflection || !reflection.trim()) {
      throw new Error("Reflection text is empty.");
    }
    fs.mkdirSync(workspace, { recursive: true });
    const entry = JSON.stringify({ date: new Date().toISOString(), reflection: reflection.trim() }) + "\n";
    fs.appendFileSync(path.join(workspace, "reflections.jsonl"), entry); // APPEND, never overwrite
    return `Saved your reflection (${reflection.trim().length} chars).`;
  }

  return (name: string, input: any): string => {
    switch (name) {
      case "get_sleep_data":
        return readData(workspace, "sleep.json");
      case "get_tasks":
        return readData(workspace, "tasks.json");
      case "get_calendar":
        return readData(workspace, "calendar.json");
      case "save_daily_reflection":
        return saveDailyReflection(input.reflection);
      default:
        return `Unknown tool: ${name}`;
    }
  };
}
