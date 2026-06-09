import type Anthropic from "@anthropic-ai/sdk";

/**
 * Everything that makes ONE agent unique.
 *
 * The runtime (loop.ts / session.ts / structured.ts) is completely generic —
 * an "agent" is just this config object plugged into it. Building a new agent
 * means writing a new AgentConfig, not new loop code.
 */
export interface AgentConfig {
  /** Short identifier, e.g. "codebase". */
  name: string;

  /** The system prompt — defines the agent's role, behavior, and safety rules. */
  systemPrompt: string;

  /** The tool schemas the model is allowed to call. */
  tools: Anthropic.Tool[];

  /**
   * Runs a tool by name and returns its result string.
   * May be sync OR async — async is what lets us route to MCP servers.
   */
  executeTool: (name: string, input: any) => Promise<string> | string;

  /** Optional safety cap on loop iterations (defaults to 10). */
  maxIterations?: number;

  /** Optional model override (e.g. MODELS.haiku) to control cost per agent.
   *  Falls back to the default MODEL when omitted. */
  model?: string;
}
