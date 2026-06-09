import fs from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { makeSafePath } from "../../core/workspace.js";

const readResumeSchema: Anthropic.Tool = {
  name: "read_resume",
  description:
    "Reads the candidate's resume as text. Use this first to learn the candidate's " +
    "skills, experience, and keywords. Input is the resume file path.",
  input_schema: {
    type: "object",
    properties: { path: { type: "string", description: "Path to the resume file, e.g. 'samples/resume.txt'." } },
    required: ["path"],
  },
};

const readJobDescriptionSchema: Anthropic.Tool = {
  name: "read_job_description",
  description:
    "Reads the target job description as text. Use this to learn the role's required " +
    "skills and keywords so you can compare them to the resume. Input is the file path.",
  input_schema: {
    type: "object",
    properties: { path: { type: "string", description: "Path to the job description file." } },
    required: ["path"],
  },
};

export const toolSchemas: Anthropic.Tool[] = [readResumeSchema, readJobDescriptionSchema];

// Per-session executor: reads are confined to this session's workspace.
export function makeExecuteTool(workspace: string): (name: string, input: any) => string {
  const safePath = makeSafePath(workspace);

  return (name: string, input: any): string => {
    switch (name) {
      case "read_resume":
        return fs.readFileSync(safePath(input.path), "utf-8");
      case "read_job_description":
        return fs.readFileSync(safePath(input.path), "utf-8");
      default:
        return `Unknown tool: ${name}`;
    }
  };
}
