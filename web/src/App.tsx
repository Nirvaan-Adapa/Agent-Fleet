import { useEffect, useRef, useState, type ChangeEvent } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { createSession, streamMessage, uploadFiles, listWorkspace, saveText, type Usage } from "./api";

// Structured replies (resume match etc.) come back as raw JSON — show those as
// code; everything else is markdown (tables, bold, lists).
function looksLikeJson(text: string): boolean {
  const t = text.trim();
  return t.startsWith("{") || t.startsWith("[");
}

// Detects a resume-match payload so we can render it as a rich card.
function parseMatch(text: string): any | null {
  if (!looksLikeJson(text)) return null;
  try {
    const d = JSON.parse(text);
    return typeof d.match_score === "number" && Array.isArray(d.missing_keywords) ? d : null;
  } catch {
    return null;
  }
}

function MatchCard({ data }: { data: any }) {
  return (
    <div className="match">
      <div className="match-head">
        <div
          className="gauge"
          style={{
            background: `radial-gradient(circle, var(--panel-2) 55%, transparent 56%), conic-gradient(var(--accent) 0% ${data.match_score}%, var(--border) ${data.match_score}% 100%)`,
          }}
        >
          <span className="gauge-num">{data.match_score}</span>
          <span className="gauge-label">/100</span>
        </div>
        {data.summary && <p className="match-summary">{data.summary}</p>}
      </div>
      {data.matching_keywords?.length > 0 && (
        <div className="kw-group">
          <h4>✅ Matching</h4>
          <div className="chips">
            {data.matching_keywords.map((k: string, i: number) => (
              <span key={i} className="chip good">{k}</span>
            ))}
          </div>
        </div>
      )}
      {data.missing_keywords?.length > 0 && (
        <div className="kw-group">
          <h4>⚠️ Missing</h4>
          <div className="chips">
            {data.missing_keywords.map((k: string, i: number) => (
              <span key={i} className="chip bad">{k}</span>
            ))}
          </div>
        </div>
      )}
      {data.recommended_changes?.length > 0 && (
        <div className="kw-group">
          <h4>💡 Recommended changes</h4>
          {data.recommended_changes.map((c: any, i: number) => (
            <div key={i} className="rec-card">
              <strong>{c.section}</strong>
              <div>{c.suggestion}</div>
              <div className="muted">{c.reason}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

interface Msg {
  role: "you" | "agent";
  text: string;
  agent?: string;
}

const AGENT_META: Record<string, { emoji: string; label: string }> = {
  codebase: { emoji: "💻", label: "Codebase" },
  analytics: { emoji: "📊", label: "Analytics" },
  dashboard: { emoji: "🗓️", label: "Dashboard" },
  support: { emoji: "🎧", label: "Support" },
  resume: { emoji: "📄", label: "Resume" },
};

function agentLabel(name?: string): string {
  if (!name) return "—";
  const m = AGENT_META[name];
  return m ? `${m.emoji} ${m.label}` : `🤖 ${name}`;
}

// Mirrors the agents' filename detection so the UI shows what each upload feeds.
function fileTag(name: string): string | null {
  const lc = name.toLowerCase();
  if (lc.includes("resume") || lc.includes("cv")) return "résumé";
  if (lc.includes("job") || lc.includes("jd") || lc.includes("description")) return "job desc";
  if (lc.includes("customers")) return "support";
  if (lc.includes("orders")) return "dataset";
  if (lc.includes("sleep") || lc.includes("tasks") || lc.includes("calendar")) return "dashboard";
  if (lc === "memory.md") return "memory";
  return null;
}

export default function App() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [files, setFiles] = useState<string[]>([]);
  const [activeAgent, setActiveAgent] = useState<string | null>(null);
  const [agentHistory, setAgentHistory] = useState<string[]>([]);
  const [jdText, setJdText] = useState("");
  const [jdSaved, setJdSaved] = useState(false);
  const [apiKey, setApiKey] = useState("");
  const [usage, setUsage] = useState<Usage | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setApiKey(localStorage.getItem("apiKey") ?? "");
  }, []);

  useEffect(() => {
    (async () => {
      const existing = localStorage.getItem("sessionId");
      const sid = existing ?? (await createSession());
      localStorage.setItem("sessionId", sid);
      setSessionId(sid);
      // Restore the visible transcript for this session (survives refresh).
      const saved = localStorage.getItem(`chat:${sid}`);
      if (saved) {
        try {
          const d = JSON.parse(saved);
          setMessages(d.messages ?? []);
          setActiveAgent(d.activeAgent ?? null);
          setAgentHistory(d.agentHistory ?? []);
        } catch {
          /* ignore corrupt cache */
        }
      }
      setFiles(await listWorkspace(sid));
    })();
  }, []);

  // Persist the transcript whenever it changes.
  useEffect(() => {
    if (sessionId) {
      localStorage.setItem(
        `chat:${sessionId}`,
        JSON.stringify({ messages, activeAgent, agentHistory })
      );
    }
  }, [messages, activeAgent, agentHistory, sessionId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, loading]);

  // Updates the last (agent) bubble in place.
  function patchLastAgent(update: (prev: Msg) => Msg) {
    setMessages((m) => {
      const copy = [...m];
      const last = copy[copy.length - 1];
      if (last && last.role === "agent") copy[copy.length - 1] = update(last);
      return copy;
    });
  }

  async function handleSend() {
    const text = input.trim();
    if (!text || !sessionId || loading) return;
    setInput("");
    // Add the user turn + an empty agent bubble we'll stream into.
    setMessages((m) => [...m, { role: "you", text }, { role: "agent", text: "" }]);
    setLoading(true);
    try {
      const res = await streamMessage(sessionId, text, apiKey, (delta) => {
        patchLastAgent((prev) => ({ ...prev, text: prev.text + delta }));
      });
      setActiveAgent(res.agent);
      setAgentHistory((h) => [res.agent, ...h].slice(0, 5));
      if (res.usage) setUsage(res.usage);
      // Finalize with the authoritative reply + agent label (also handles
      // one-shot agents like resume that don't stream deltas).
      patchLastAgent(() => ({ role: "agent", text: res.reply, agent: res.agent }));
    } catch (e) {
      patchLastAgent(() => ({ role: "agent", text: "⚠️ " + (e as Error).message }));
    } finally {
      setLoading(false);
    }
  }

  async function handleUpload(e: ChangeEvent<HTMLInputElement>) {
    if (!e.target.files || !sessionId) return;
    await uploadFiles(sessionId, e.target.files);
    setFiles(await listWorkspace(sessionId));
    e.target.value = "";
  }

  async function handleSaveJd() {
    if (!jdText.trim() || !sessionId) return;
    await saveText(sessionId, "job-description.txt", jdText);
    setFiles(await listWorkspace(sessionId));
    setJdSaved(true);
    setTimeout(() => setJdSaved(false), 2000);
  }

  function newSession() {
    const sid = localStorage.getItem("sessionId");
    if (sid) localStorage.removeItem(`chat:${sid}`);
    localStorage.removeItem("sessionId");
    window.location.reload();
  }

  return (
    <div className="app">
      <aside className="sidebar">
        <h1>🤖 Agent Fleet</h1>

        <div className="panel">
          <h2>Your data</h2>
          <label className="upload-btn">
            + Upload files
            <input type="file" multiple onChange={handleUpload} hidden />
          </label>
          <p className="muted small">
            Name files so agents find them: <b>orders</b>.json/.xlsx (analytics + support),{" "}
            <b>customers</b>.json (support), <b>sleep</b>/<b>tasks</b>/<b>calendar</b>.json (dashboard),
            anything with <b>resume</b> or <b>job</b> in the name (resume match). Code files: any name.
          </p>
          <ul className="files">
            {files.length === 0 && <li className="muted">No uploads yet — using sample data.</li>}
            {files.map((f) => {
              const tag = fileTag(f);
              return (
                <li key={f}>
                  📎 {f}
                  {tag && <span className="file-tag">{tag}</span>}
                </li>
              );
            })}
          </ul>
        </div>

        <div className="panel">
          <h2>Paste job description</h2>
          <textarea
            className="jd-input"
            value={jdText}
            onChange={(e) => setJdText(e.target.value)}
            placeholder="Paste a job description here instead of uploading a file…"
            rows={5}
          />
          <button className="upload-btn" onClick={handleSaveJd} disabled={!jdText.trim() || !sessionId}>
            {jdSaved ? "✓ Saved" : "Save Job Description"}
          </button>
        </div>

        <div className="panel">
          <h2>Active agent</h2>
          <div className="agent-chip">{agentLabel(activeAgent ?? undefined)}</div>
        </div>

        <div className="panel">
          <h2>Agent history</h2>
          {agentHistory.length === 0 ? (
            <div className="muted">No agents used yet.</div>
          ) : (
            <ol className="history">
              {agentHistory.map((a, i) => (
                <li key={i} className={i === 0 ? "current" : ""}>
                  {agentLabel(a)}
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="panel">
          <h2>API key (optional)</h2>
          <input
            className="key-input"
            type="password"
            value={apiKey}
            onChange={(e) => {
              setApiKey(e.target.value);
              localStorage.setItem("apiKey", e.target.value);
            }}
            placeholder="sk-ant-…  (uses demo key if blank)"
          />
        </div>

        {usage && (
          <div className="panel">
            <h2>Usage (est.)</h2>
            <div className="cost">${usage.estCostUsd.toFixed(4)}</div>
            <div className="muted small">
              {(usage.inputTokens + usage.outputTokens).toLocaleString()} tokens ·{" "}
              {usage.cacheReadTokens.toLocaleString()} cached
            </div>
          </div>
        )}

        <button className="reset" onClick={newSession}>
          ↻ New session
        </button>
      </aside>

      <main className="chat">
        <div className="messages">
          {messages.length === 0 && (
            <div className="empty">
              <p>Ask anything — I'll route it to the right specialist.</p>
              <ul>
                <li>"Where is the agent loop implemented?" → 💻</li>
                <li>"What's total revenue, excluding refunds?" → 📊</li>
                <li>"What should I focus on today?" → 🗓️</li>
                <li>"I'd like a refund for my order" → 🎧</li>
              </ul>
              <p className="muted">Upload your own resume, dataset, or code on the left to use your data.</p>
            </div>
          )}

          {messages.map((m, i) => {
            const match = m.role === "agent" ? parseMatch(m.text) : null;
            return (
              <div key={i} className={`bubble ${m.role}`}>
                {m.role === "agent" && m.agent && <div className="bubble-tag">{agentLabel(m.agent)}</div>}
                {m.role === "agent" && m.text === "" ? (
                  <div className="typing">…thinking</div>
                ) : match ? (
                  <MatchCard data={match} />
                ) : m.role === "agent" && !looksLikeJson(m.text) ? (
                  <div className="md">
                    <ReactMarkdown remarkPlugins={[remarkGfm]}>{m.text}</ReactMarkdown>
                  </div>
                ) : (
                  <pre>{m.text}</pre>
                )}
              </div>
            );
          })}

          <div ref={endRef} />
        </div>

        <div className="composer">
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && handleSend()}
            placeholder={sessionId ? "Type a message…" : "Connecting…"}
            disabled={!sessionId || loading}
          />
          <button onClick={handleSend} disabled={!sessionId || loading}>
            Send
          </button>
        </div>
      </main>
    </div>
  );
}
