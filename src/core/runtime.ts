import type Anthropic from "@anthropic-ai/sdk";
import type { AgentConfig } from "./types.js";

/** Pulls the text out of a final assistant message. */
export function extractText(response: Anthropic.Message): string {
  return response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("\n");
}

/**
 * Runs one tool via the agent's executeTool, but NEVER throws. On error it
 * returns the message as content + isError=true, so the model sees the failure
 * and can recover instead of the whole agent crashing.
 */
export async function safeExecute(
  config: AgentConfig,
  name: string,
  input: any
): Promise<{ content: string; isError: boolean }> {
  try {
    return { content: await config.executeTool(name, input), isError: false };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { content: `Error running ${name}: ${message}`, isError: true };
  }
}

/**
 * Executes every tool_use block in a model response and returns the matching
 * tool_result blocks (in order). Shared by the loop and the chat session.
 */
export async function runToolCalls(
  config: AgentConfig,
  content: Anthropic.ContentBlock[]
): Promise<Anthropic.ToolResultBlockParam[]> {
  const results: Anthropic.ToolResultBlockParam[] = [];
  for (const block of content) {
    if (block.type !== "tool_use") continue;
    console.log(`  ↳ tool: ${block.name}(${JSON.stringify(block.input)})`);
    const { content: result, isError } = await safeExecute(config, block.name, block.input);
    results.push({
      type: "tool_result",
      tool_use_id: block.id,
      content: result,
      is_error: isError,
    });
  }
  return results;
}
