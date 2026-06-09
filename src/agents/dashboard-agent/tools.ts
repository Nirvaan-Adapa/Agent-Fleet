import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";

// READ tools — mock data (in a real app these call Oura/Calendar/Todoist APIs).
function getSleepData(): string {
  return JSON.stringify({
    last_night: { hours: 6.5, quality: "fair", deep_sleep_hours: 1.2, awakenings: 3 },
    week_average_hours: 6.8,
    target_hours: 7.5,
    note: "Below your 7.5h target for 4 nights running — energy may be lower today.",
  });
}
function getTasks(): string {
  return JSON.stringify([
    { task: "Finish certification study block", priority: "high", due: "today" },
    { task: "Review teammate's PR", priority: "high", due: "today" },
    { task: "Submit expense report", priority: "medium", due: "today" },
    { task: "Plan Q3 roadmap", priority: "low", due: "next week" },
    { task: "Call dentist", priority: "low", due: "overdue" },
  ]);
}
function getCalendar(): string {
  return JSON.stringify([
    { time: "10:00", title: "Team standup", duration_min: 15 },
    { time: "13:00", title: "1:1 with manager", duration_min: 30 },
    { time: "15:30", title: "Dentist appointment", duration_min: 60 },
  ]);
}

const noInput = { type: "object" as const, properties: {}, required: [] as string[] };

export const toolSchemas: Anthropic.Tool[] = [
  {
    name: "get_sleep_data",
    description:
      "Returns the user's recent sleep data (last night + weekly average vs target). " +
      "Use this to gauge the user's likely energy level when planning their day.",
    input_schema: noInput,
  },
  {
    name: "get_tasks",
    description:
      "Returns the user's current to-do list with priority and due date for each task.",
    input_schema: noInput,
  },
  {
    name: "get_calendar",
    description: "Returns today's calendar events with times and durations.",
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

// Per-session executor: the WRITE tool now saves into this session's workspace.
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
        return getSleepData();
      case "get_tasks":
        return getTasks();
      case "get_calendar":
        return getCalendar();
      case "save_daily_reflection":
        return saveDailyReflection(input.reflection);
      default:
        return `Unknown tool: ${name}`;
    }
  };
}
