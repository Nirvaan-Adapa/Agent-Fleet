import type Anthropic from "@anthropic-ai/sdk";
import { createMessage, MODEL } from "./client.js";
import { extractText, runToolCalls } from "./runtime.js";
import type { AgentConfig } from "./types.js";

/**
 * The generic single-shot agent loop: ask one question, run tools until the
 * model produces a final answer, return that answer. Works for ANY AgentConfig.
 */
export async function runAgent(config: AgentConfig, userInput: string): Promise<string> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: userInput }];
  const maxIterations = config.maxIterations ?? 10;

  for (let i = 0; i < maxIterations; i++) {
    const response = await createMessage({
      model: config.model ?? MODEL,
      max_tokens: 2048,
      system: config.systemPrompt,
      tools: config.tools,
      messages,
    });

    messages.push({ role: "assistant", content: response.content });

    if (response.stop_reason !== "tool_use") {
      return extractText(response);
    }

    messages.push({ role: "user", content: await runToolCalls(config, response.content) });
  }

  return "Stopped: reached the maximum number of steps without a final answer.";
}
