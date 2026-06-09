import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { makeSafePath } from "../../core/workspace.js";

// Static schemas.
const listFilesSchema: Anthropic.Tool = {
  name: "list_files",
  description:
    "Lists files and folders in a directory of the project. Use this to discover what " +
    "exists before reading or searching. Input is a directory path relative to the " +
    "project root; defaults to the root if omitted. Folders show a trailing slash.",
  input_schema: {
    type: "object",
    properties: { dir: { type: "string", description: "Directory path relative to project root, e.g. 'src'." } },
    required: [],
  },
};
const readFileSchema: Anthropic.Tool = {
  name: "read_file",
  description:
    "Reads and returns the full text contents of a single file in the project. Use this " +
    "after locating a file (via list_files or search_code). Input is a file path relative " +
    "to the project root.",
  input_schema: {
    type: "object",
    properties: { path: { type: "string", description: "File path relative to project root." } },
    required: ["path"],
  },
};
const searchCodeSchema: Anthropic.Tool = {
  name: "search_code",
  description:
    "Searches the contents of all project files for a text match. Use when the user asks " +
    "where a function, error message, route, component, or config value appears. Returns " +
    "matching file paths. NOT an internet search.",
  input_schema: {
    type: "object",
    properties: { query: { type: "string", description: "Text to search for in file contents." } },
    required: ["query"],
  },
};

export const toolSchemas: Anthropic.Tool[] = [listFilesSchema, readFileSchema, searchCodeSchema];

// Per-session executor: every file operation is confined to THIS workspace
// (for the web app, that's the user's uploaded codebase).
export function makeExecuteTool(workspace: string): (name: string, input: any) => string {
  const safePath = makeSafePath(workspace);

  function listFiles(dir: string = "."): string {
    const entries = fs.readdirSync(safePath(dir), { withFileTypes: true });
    return entries.map((e) => (e.isDirectory() ? `${e.name}/` : e.name)).join("\n");
  }

  function readFile(p: string): string {
    const text = fs.readFileSync(safePath(p), "utf-8");
    const MAX = 8000; // chars — keep a single big uploaded file from flooding the window
    return text.length > MAX
      ? text.slice(0, MAX) +
          `\n…[truncated ${text.length - MAX} chars — use search_code to find a specific section]`
      : text;
  }

  function searchCode(query: string): string {
    const entries = fs.readdirSync(workspace, { recursive: true, withFileTypes: true });
    const matches: string[] = [];
    for (const entry of entries) {
      if (entry.isDirectory()) continue;
      if (entry.parentPath.includes("node_modules")) continue;
      const fullPath = path.join(entry.parentPath, entry.name);
      try {
        if (fs.readFileSync(fullPath, "utf-8").includes(query)) {
          matches.push(path.relative(workspace, fullPath));
        }
      } catch {
        // unreadable (binary, permissions) — skip
      }
    }
    return matches.length > 0 ? matches.join("\n") : `No files contain "${query}".`;
  }

  return (name: string, input: any): string => {
    switch (name) {
      case "list_files":
        return listFiles(input.dir);
      case "read_file":
        return readFile(input.path);
      case "search_code":
        return searchCode(input.query);
      default:
        return `Unknown tool: ${name}`;
    }
  };
}
