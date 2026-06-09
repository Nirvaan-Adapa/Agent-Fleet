import type Anthropic from "@anthropic-ai/sdk";
import { createMessage, streamMessage, MODEL, MODELS } from "./client.js";
import { extractText, runToolCalls } from "./runtime.js";
import type { AgentConfig } from "./types.js";

// How much of the context window we let the running history occupy. Real
// windows are 200k+, but a small budget makes trimming easy to observe.
const MAX_CONTEXT_TOKENS = 8000;

// A rough token estimate (~4 chars per token) — accurate enough for budgeting.
function estimateTokens(messages: Anthropic.MessageParam[]): number {
  return Math.ceil(JSON.stringify(messages).length / 4);
}

// True if this message is a user turn carrying tool_result blocks (which would
// be orphaned — and rejected by the API — if it no longer follows its tool_use).
function isOrphanedToolResult(msg: Anthropic.MessageParam): boolean {
  return (
    msg.role === "user" &&
    Array.isArray(msg.content) &&
    msg.content.some((block) => typeof block === "object" && block.type === "tool_result")
  );
}

// Keeps the conversation under budget by dropping the OLDEST turns, while
// preserving validity (never leaves an orphaned tool_result at the front).
function trimContext(messages: Anthropic.MessageParam[]): Anthropic.MessageParam[] {
  if (estimateTokens(messages) <= MAX_CONTEXT_TOKENS) return messages;

  const first = messages[0]; // preserve the original task for context
  let rest = messages.slice(1);

  while (estimateTokens([first, ...rest]) > MAX_CONTEXT_TOKENS && rest.length > 2) {
    rest.shift();
  }
  while (rest.length > 0 && isOrphanedToolResult(rest[0])) {
    rest.shift();
  }

  console.log(`  ✂ context trimmed: ${messages.length} → ${1 + rest.length} messages`);
  return [first, ...rest];
}

// A real human turn (string content), as opposed to a tool_result-carrying turn.
function isUserText(msg: Anthropic.MessageParam): boolean {
  return msg.role === "user" && typeof msg.content === "string";
}

// Summarizes older turns into a few sentences with a cheap model, so we keep the
// GIST at a fraction of the tokens instead of deleting it (compaction).
async function summarize(messages: Anthropic.MessageParam[]): Promise<string> {
  const transcript = messages
    .map((m) => `${m.role}: ${typeof m.content === "string" ? m.content : "[tool activity]"}`)
    .join("\n")
    .slice(0, 12000);
  const res = await createMessage({
    model: MODELS.haiku,
    max_tokens: 300,
    system:
      "Summarize the conversation so far in 3-5 sentences. Preserve key facts, decisions, " +
      "and current state (e.g. verified identity, completed actions, open questions).",
    messages: [{ role: "user", content: transcript }],
  });
  return res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join(" ");
}

// Like trimContext, but replaces old turns with a SUMMARY (keeping continuity at
// far fewer tokens) instead of dropping them. Falls back to a plain trim when the
// conversation is too short to be worth summarizing.
async function compactContext(
  messages: Anthropic.MessageParam[]
): Promise<Anthropic.MessageParam[]> {
  if (estimateTokens(messages) <= MAX_CONTEXT_TOKENS) return messages;

  const KEEP_RECENT = 6;
  if (messages.length <= KEEP_RECENT + 2) return trimContext(messages);

  const head = messages[0]; // original task (a user turn)
  const middle = messages.slice(1, messages.length - KEEP_RECENT);
  let recent = messages.slice(messages.length - KEEP_RECENT);

  // The recent window must start on a real human turn so alternation stays valid
  // after we insert the assistant summary (and no orphaned tool_results remain).
  while (recent.length > 0 && !isUserText(recent[0])) recent.shift();
  if (recent.length === 0) return trimContext(messages);

  const summary = await summarize([head, ...middle]);
  const summaryTurn: Anthropic.MessageParam = {
    role: "assistant",
    content: `[Summary of earlier conversation]\n${summary}`,
  };

  console.log(`  🗜 context compacted: ${messages.length} → ${2 + recent.length} messages`);
  return [head, summaryTurn, ...recent];
}

/**
 * The generic multi-turn chat session: holds conversation history across
 * ask() calls (memory) and trims it to stay within budget. Works for ANY
 * AgentConfig — including one composed with MCP tools (see core/mcp.ts).
 */
export class ChatSession {
  private messages: Anthropic.MessageParam[] = [];

  constructor(private config: AgentConfig) {}

  // For persistence: dump/restore the conversation so it survives a restart.
  getHistory(): Anthropic.MessageParam[] {
    return this.messages;
  }
  restore(messages: Anthropic.MessageParam[]): void {
    this.messages = messages;
  }

  async ask(userInput: string): Promise<string> {
    this.messages.push({ role: "user", content: userInput });
    this.messages = await compactContext(this.messages);
    const maxIterations = this.config.maxIterations ?? 10;

    for (let i = 0; i < maxIterations; i++) {
      const response = await createMessage({
        model: this.config.model ?? MODEL,
        max_tokens: 1024,
        system: this.config.systemPrompt,
        tools: this.config.tools,
        messages: this.messages,
      });

      this.messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason !== "tool_use") {
        return extractText(response);
      }

      this.messages.push({
        role: "user",
        content: await runToolCalls(this.config, response.content),
      });
    }

    return "Stopped: reached the maximum number of steps without a final answer.";
  }

  // Same loop as ask(), but streams text deltas to onText as they arrive.
  async askStream(userInput: string, onText: (delta: string) => void): Promise<string> {
    this.messages.push({ role: "user", content: userInput });
    this.messages = await compactContext(this.messages);
    const maxIterations = this.config.maxIterations ?? 10;

    for (let i = 0; i < maxIterations; i++) {
      const response = await streamMessage(
        {
          model: this.config.model ?? MODEL,
          max_tokens: 1024,
          system: this.config.systemPrompt,
          tools: this.config.tools,
          messages: this.messages,
        },
        onText
      );

      this.messages.push({ role: "assistant", content: response.content });

      if (response.stop_reason !== "tool_use") {
        return extractText(response);
      }

      this.messages.push({
        role: "user",
        content: await runToolCalls(this.config, response.content),
      });
    }

    return "Stopped: reached the maximum number of steps without a final answer.";
  }
}
