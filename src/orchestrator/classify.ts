import { createMessage, MODELS } from "../core/client.js";
import { ROUTABLE } from "./agents.js";

/**
 * Decides which agent should handle a message. Uses a CHEAP Haiku call — this
 * is the "cheap router" cost lesson: classification is simple, so don't pay
 * Sonnet for it. Returns one of the ROUTABLE keys.
 */
export async function classify(message: string, currentAgent: string | null): Promise<string> {
  const list = Object.entries(ROUTABLE)
    .map(([key, a]) => `- ${key}: ${a.description}`)
    .join("\n");

  const stickiness = currentAgent
    ? `\nThe user is currently talking to the "${currentAgent}" agent. Keep them with ` +
      `"${currentAgent}" UNLESS the message clearly belongs to a different agent ` +
      `(this avoids breaking multi-step flows like identity verification).`
    : "";

  const system =
    `You route a user message to exactly ONE specialist agent.\nAgents:\n${list}${stickiness}\n\n` +
    `Reply with ONLY the agent key — one of: ${Object.keys(ROUTABLE).join(", ")}. No other words.`;

  const res = await createMessage({
    model: MODELS.haiku, // cheap classification
    max_tokens: 16,
    system,
    messages: [{ role: "user", content: message }],
  });

  const text = res.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("")
    .toLowerCase();

  // Be forgiving: match whichever known key appears; fall back sensibly.
  const keys = Object.keys(ROUTABLE);
  return keys.find((k) => text.includes(k)) ?? currentAgent ?? "codebase";
}
