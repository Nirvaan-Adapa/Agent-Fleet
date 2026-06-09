import type Anthropic from "@anthropic-ai/sdk";
import type { z } from "zod";
import { createMessage, MODEL } from "./client.js";
import { safeExecute } from "./runtime.js";
import type { AgentConfig } from "./types.js";

export interface StructuredOptions<T> {
  /** The name of the "output tool" the model must call to deliver its answer. */
  outputToolName: string;
  /** Zod schema that validates the output tool's input (the structured result). */
  schema: z.ZodType<T>;
  /** The user's request / task. */
  userInput: string;
}

/**
 * The generic structured-output loop. The agent investigates with its normal
 * tools, then delivers a final answer by calling `outputToolName`. That call's
 * input is validated against `schema`; on failure the error is fed back so the
 * model can retry (the validation-retry loop). Returns the validated, typed data.
 *
 * NOTE: config.tools MUST include the output tool's schema.
 */
export async function runStructured<T>(
  config: AgentConfig,
  opts: StructuredOptions<T>
): Promise<T> {
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: opts.userInput }];
  const maxIterations = config.maxIterations ?? 10;

  // tool_choice control: normally "auto" (let the model investigate freely), but
  // if it tries to answer WITHOUT calling the output tool, we FORCE the output
  // tool on the next turn so we always get structured data back.
  let forceOutput = false;

  for (let i = 0; i < maxIterations; i++) {
    const response = await createMessage({
      model: config.model ?? MODEL,
      max_tokens: 4096,
      system: config.systemPrompt,
      tools: config.tools,
      tool_choice: forceOutput
        ? { type: "tool", name: opts.outputToolName }
        : { type: "auto" },
      messages,
    });
    forceOutput = false;
    messages.push({ role: "assistant", content: response.content });

    const toolResults: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type !== "tool_use") continue;
      console.log(`  ↳ tool: ${block.name}`);

      if (block.name === opts.outputToolName) {
        // Layer 2 of structured output: validate in OUR code.
        const parsed = opts.schema.safeParse(block.input);
        if (parsed.success) {
          return parsed.data;
        }
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          is_error: true,
          content:
            `Validation failed: ${parsed.error.message}. ` +
            `Call ${opts.outputToolName} again with corrected data.`,
        });
      } else {
        const { content, isError } = await safeExecute(config, block.name, block.input);
        toolResults.push({
          type: "tool_result",
          tool_use_id: block.id,
          content,
          is_error: isError,
        });
      }
    }

    if (toolResults.length === 0) {
      forceOutput = true; // model answered in prose — FORCE the output tool next turn
      messages.push({
        role: "user",
        content: `Please call ${opts.outputToolName} with your result.`,
      });
    } else {
      messages.push({ role: "user", content: toolResults });
    }
  }

  throw new Error("Structured run did not complete within the step limit.");
}
