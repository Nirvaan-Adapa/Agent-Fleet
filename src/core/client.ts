import "dotenv/config"; // loads ANTHROPIC_API_KEY from .env
import { AsyncLocalStorage } from "node:async_hooks";
import Anthropic from "@anthropic-ai/sdk";

// ── BYOK: a per-request store for an optional user-supplied API key. ──────────
// The server wraps each request in requestContext.run({ apiKey }, ...), and
// getClient() builds a client with that key — falling back to the env key.
export const requestContext = new AsyncLocalStorage<{ apiKey?: string }>();

const defaultClient = new Anthropic({ maxRetries: 0 });
export const client = defaultClient;

function getClient(): Anthropic {
  const key = requestContext.getStore()?.apiKey;
  return key ? new Anthropic({ apiKey: key, maxRetries: 0 }) : defaultClient;
}

// Model tiers — pick per agent to control cost.
export const MODELS = {
  sonnet: "claude-sonnet-4-6",
  haiku: "claude-haiku-4-5",
} as const;

export const MODEL = MODELS.sonnet;

// ── Usage + cost tracking (approximate $/M-token rates) ──────────────────────
export const usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  estCostUsd: 0,
};
export function getUsage() {
  return { ...usage };
}

function priceFor(model?: string) {
  const haiku = (model ?? "").includes("haiku");
  return haiku
    ? { in: 1, out: 5, cacheRead: 0.1, cacheWrite: 1.25 }
    : { in: 3, out: 15, cacheRead: 0.3, cacheWrite: 3.75 };
}

// Adds cache breakpoints to the STATIC parts of the request (tools + system).
function addCaching(
  params: Anthropic.MessageCreateParamsNonStreaming
): Anthropic.MessageCreateParamsNonStreaming {
  const cached = { ...params };
  if (cached.tools && cached.tools.length > 0) {
    cached.tools = cached.tools.map((tool, i) =>
      i === cached.tools!.length - 1
        ? { ...tool, cache_control: { type: "ephemeral" as const } }
        : tool
    );
  }
  if (typeof cached.system === "string") {
    cached.system = [
      { type: "text", text: cached.system, cache_control: { type: "ephemeral" as const } },
    ];
  }
  return cached;
}

// Calls the model: caching + retry/backoff + usage accounting + BYOK client.
export async function createMessage(
  params: Anthropic.MessageCreateParamsNonStreaming
): Promise<Anthropic.Message> {
  const MAX_ATTEMPTS = 4;
  const cachedParams = addCaching(params);
  const c = getClient();

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const response = await c.messages.create(cachedParams);
      const u = response.usage;
      const inT = u.input_tokens ?? 0;
      const outT = u.output_tokens ?? 0;
      const crT = u.cache_read_input_tokens ?? 0;
      const cwT = u.cache_creation_input_tokens ?? 0;
      const p = priceFor(cachedParams.model);
      usage.inputTokens += inT;
      usage.outputTokens += outT;
      usage.cacheReadTokens += crT;
      usage.cacheWriteTokens += cwT;
      usage.estCostUsd += (inT * p.in + outT * p.out + crT * p.cacheRead + cwT * p.cacheWrite) / 1_000_000;
      console.log(`  📊 in=${inT} cache_read=${crT} cache_write=${cwT} out=${outT}`);
      return response;
    } catch (err) {
      const status = (err as any)?.status as number | undefined;
      const retryable = status === 429 || status === 529 || (status !== undefined && status >= 500);
      if (!retryable || attempt === MAX_ATTEMPTS) throw err;

      const retryAfter = Number((err as any)?.headers?.get?.("retry-after"));
      const delayMs =
        Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 1000 * 2 ** (attempt - 1);
      console.log(`  ⚠ API ${status}; retry ${attempt}/${MAX_ATTEMPTS} in ${delayMs}ms`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw new Error("unreachable");
}

// Streaming variant: forwards text deltas to onText as they arrive, and still
// returns the complete final Message (so the tool-use loop works unchanged).
export async function streamMessage(
  params: Anthropic.MessageCreateParamsNonStreaming,
  onText: (delta: string) => void
): Promise<Anthropic.Message> {
  const cachedParams = addCaching(params);
  const c = getClient();
  const stream = c.messages.stream(cachedParams);
  stream.on("text", (delta: string) => onText(delta));
  const final = await stream.finalMessage();

  const u = final.usage;
  const inT = u.input_tokens ?? 0;
  const outT = u.output_tokens ?? 0;
  const crT = u.cache_read_input_tokens ?? 0;
  const cwT = u.cache_creation_input_tokens ?? 0;
  const p = priceFor(cachedParams.model);
  usage.inputTokens += inT;
  usage.outputTokens += outT;
  usage.cacheReadTokens += crT;
  usage.cacheWriteTokens += cwT;
  usage.estCostUsd += (inT * p.in + outT * p.out + crT * p.cacheRead + cwT * p.cacheWrite) / 1_000_000;
  console.log(`  📊 (stream) in=${inT} cache_read=${crT} out=${outT}`);
  return final;
}
