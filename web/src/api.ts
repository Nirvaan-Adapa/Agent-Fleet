// Dev: "/api" (Vite proxies to :3001). Prod: set VITE_API_BASE to your deployed
// backend, e.g. "https://agent-fleet-api.onrender.com/api".
const BASE = import.meta.env.VITE_API_BASE ?? "/api";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  estCostUsd: number;
}

export interface ChatResponse {
  sessionId: string;
  agent: string;
  reply: string;
  switched: boolean;
  usage?: Usage;
}

export async function createSession(): Promise<string> {
  const r = await fetch(`${BASE}/session`, { method: "POST" });
  return (await r.json()).sessionId as string;
}

export async function sendMessage(
  sessionId: string,
  message: string,
  apiKey?: string
): Promise<ChatResponse> {
  const r = await fetch(`${BASE}/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, message, apiKey: apiKey || undefined }),
  });
  if (!r.ok) throw new Error((await r.json()).error ?? "Chat request failed");
  return r.json();
}

// Streaming chat: parses the SSE response with a stream reader (EventSource
// can't POST). Calls onDelta for each text chunk; resolves with the final result.
export async function streamMessage(
  sessionId: string,
  message: string,
  apiKey: string | undefined,
  onDelta: (text: string) => void
): Promise<ChatResponse> {
  const r = await fetch(`${BASE}/chat/stream`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, message, apiKey: apiKey || undefined }),
  });
  if (!r.ok || !r.body) {
    const err = await r.json().catch(() => ({}));
    throw new Error(err.error ?? "Stream request failed");
  }

  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let final: ChatResponse | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split("\n\n");
    buffer = parts.pop() ?? ""; // keep the trailing partial event
    for (const part of parts) {
      let event = "message";
      let data = "";
      for (const line of part.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).trim();
      }
      if (!data) continue;
      const parsed = JSON.parse(data);
      if (event === "delta") onDelta(parsed.text);
      else if (event === "done") final = parsed;
      else if (event === "error") throw new Error(parsed.error);
    }
  }
  if (!final) throw new Error("Stream ended without a result");
  return final;
}

export async function uploadFiles(sessionId: string, files: FileList): Promise<string[]> {
  const fd = new FormData();
  fd.append("sessionId", sessionId);
  for (const f of Array.from(files)) fd.append("files", f);
  const r = await fetch(`${BASE}/upload`, { method: "POST", body: fd });
  return (await r.json()).saved as string[];
}

export async function saveText(sessionId: string, name: string, content: string): Promise<string> {
  const r = await fetch(`${BASE}/text`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, name, content }),
  });
  if (!r.ok) throw new Error((await r.json()).error ?? "Save failed");
  return (await r.json()).saved as string;
}

export async function listWorkspace(sessionId: string): Promise<string[]> {
  const r = await fetch(`${BASE}/workspace/${sessionId}`);
  return (await r.json()).files as string[];
}
