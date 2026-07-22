import express from "express";
import cors from "cors";
import multer from "multer";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { PDFParse } from "pdf-parse";
import * as XLSX from "xlsx";
import { Orchestrator } from "../orchestrator/orchestrator.js";
import { PROJECT_ROOT } from "../core/workspace.js";
import { requestContext, getUsage, isTransientApiError } from "../core/client.js";

// Maps raw API/SDK failures to something a demo audience should actually read
// (the raw error is still logged server-side for debugging).
function friendlyError(err: unknown): { httpStatus: number; message: string } {
  const status = (err as any)?.status as number | undefined;
  const msg = err instanceof Error ? err.message : String(err);
  if (status === 401)
    return { httpStatus: 401, message: "That API key was rejected — double-check it (or clear it to use the demo key)." };
  if (status === 429)
    return { httpStatus: 429, message: "Rate limit reached — give it a few seconds and try again." };
  if (isTransientApiError(err))
    return { httpStatus: 503, message: "The model is a bit overloaded right now — please try again in a moment." };
  return { httpStatus: 500, message: msg };
}

// Protects the SERVER's own API key when users haven't supplied their own (BYOK).
const SPEND_CAP_USD = Number(process.env.SPEND_CAP_USD) || 5;

const UPLOADS_ROOT = path.join(PROJECT_ROOT, "uploads");
fs.mkdirSync(UPLOADS_ROOT, { recursive: true });

// ── In-memory session store. Each session = its own workspace + orchestrator. ──
interface Session {
  id: string;
  workspace: string;
  orchestrator: Orchestrator;
}
const sessions = new Map<string, Session>();

function getOrCreateSession(id?: string): Session {
  if (id && sessions.has(id)) return sessions.get(id)!;
  const sid = id && /^[\w-]+$/.test(id) ? id : randomUUID();
  const workspace = path.join(UPLOADS_ROOT, sid);
  fs.mkdirSync(workspace, { recursive: true });
  const session: Session = { id: sid, workspace, orchestrator: new Orchestrator(workspace) };
  sessions.set(sid, session);
  return session;
}

// Multer drops files in a temp dir; we then convert/move them into the session
// workspace so the (text-only) agents can read them.
const upload = multer({ dest: path.join(UPLOADS_ROOT, "_tmp") });

/**
 * Turns an uploaded file into a TEXT-readable form the agents can consume:
 *   .pdf         → extracted text (.txt)
 *   .xlsx / .xls → rows as JSON (.json)  [so an uploaded orders.xlsx feeds analytics]
 *   everything else → kept as-is (already text: .txt/.md/.json/.csv/code)
 * Binary formats MUST be converted here — the agents only read UTF-8.
 */
async function ingestFile(tempPath: string, originalName: string, workspace: string): Promise<string> {
  const safeBase = path.basename(originalName);
  const ext = path.extname(safeBase).toLowerCase();
  const stem = safeBase.slice(0, safeBase.length - ext.length) || safeBase;

  if (ext === ".pdf") {
    const parser = new PDFParse({ data: fs.readFileSync(tempPath) });
    const result = await parser.getText();
    await parser.destroy();
    const out = `${stem}.txt`;
    fs.writeFileSync(path.join(workspace, out), result.text);
    fs.rmSync(tempPath, { force: true });
    return out;
  }

  if (ext === ".xlsx" || ext === ".xls") {
    const wb = XLSX.read(fs.readFileSync(tempPath));
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json(sheet);
    const out = `${stem}.json`;
    fs.writeFileSync(path.join(workspace, out), JSON.stringify(rows, null, 2));
    fs.rmSync(tempPath, { force: true });
    return out;
  }

  fs.renameSync(tempPath, path.join(workspace, safeBase));
  return safeBase;
}

const app = express();
app.use(cors());
app.use(express.json());

app.get("/", (_req, res) =>
  res.json({
    service: "agent-fleet-api",
    status: "ok",
    health: "/api/health",
    endpoints: ["/api/session", "/api/chat", "/api/chat/stream", "/api/upload", "/api/workspace/:id"],
  })
);

app.get("/api/health", (_req, res) => res.json({ ok: true }));

// Create a new session (the browser calls this once on load).
app.post("/api/session", (_req, res) => {
  const s = getOrCreateSession();
  res.json({ sessionId: s.id });
});

// Upload one or more files into the session workspace (this is "bring your own data").
app.post("/api/upload", upload.array("files"), async (req, res) => {
  const sessionId = (req.body?.sessionId as string) || (req.header("x-session-id") ?? undefined);
  const s = getOrCreateSession(sessionId);
  const files = (req.files as Express.Multer.File[]) ?? [];
  try {
    const saved: string[] = [];
    for (const f of files) saved.push(await ingestFile(f.path, f.originalname, s.workspace));
    res.json({ sessionId: s.id, saved });
  } catch (err) {
    console.error("upload error:", err);
    res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
  }
});

// Save pasted text (e.g. a job description) into the workspace as a file, so the
// user doesn't have to create a document just to paste a JD.
app.post("/api/text", (req, res) => {
  const { sessionId, name, content } = req.body ?? {};
  if (typeof name !== "string" || typeof content !== "string" || !content.trim()) {
    return res.status(400).json({ error: "name and content are required" });
  }
  const s = getOrCreateSession(sessionId);
  const safeName = path.basename(name);
  fs.writeFileSync(path.join(s.workspace, safeName), content);
  res.json({ sessionId: s.id, saved: safeName });
});

// List what the user has uploaded (handy for the UI).
app.get("/api/workspace/:sessionId", (req, res) => {
  const s = getOrCreateSession(req.params.sessionId);
  const files = fs.existsSync(s.workspace)
    ? fs.readdirSync(s.workspace).filter((f) => !f.endsWith(".jsonl") && !f.startsWith("."))
    : [];
  res.json({ sessionId: s.id, files });
});

// The main endpoint: route a message through the orchestrator for this session.
app.post("/api/chat", async (req, res) => {
  const { sessionId, message, apiKey } = req.body ?? {};
  if (typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "message is required" });
  }
  const usingOwnKey = typeof apiKey === "string" && apiKey.trim().length > 0;

  // The spend cap only guards the server's key; BYOK users pay their own way.
  if (!usingOwnKey && getUsage().estCostUsd >= SPEND_CAP_USD) {
    return res.status(402).json({
      error: `Demo spend cap of $${SPEND_CAP_USD} reached. Add your own API key to keep going.`,
    });
  }

  const s = getOrCreateSession(sessionId);
  try {
    const result = await requestContext.run(
      { apiKey: usingOwnKey ? apiKey.trim() : undefined },
      () => s.orchestrator.handle(message)
    );
    res.json({ sessionId: s.id, ...result, usage: getUsage() });
  } catch (err) {
    console.error("chat error:", err);
    const f = friendlyError(err);
    res.status(f.httpStatus).json({ error: f.message });
  }
});

// Streaming chat over Server-Sent Events. The frontend reads it with fetch +
// a stream reader (EventSource can't POST). Events: "delta", "done", "error".
app.post("/api/chat/stream", async (req, res) => {
  const { sessionId, message, apiKey } = req.body ?? {};
  if (typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "message is required" });
  }
  const usingOwnKey = typeof apiKey === "string" && apiKey.trim().length > 0;
  if (!usingOwnKey && getUsage().estCostUsd >= SPEND_CAP_USD) {
    return res.status(402).json({
      error: `Demo spend cap of $${SPEND_CAP_USD} reached. Add your own API key to keep going.`,
    });
  }

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  const send = (event: string, data: unknown) =>
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

  const s = getOrCreateSession(sessionId);
  try {
    const result = await requestContext.run({ apiKey: usingOwnKey ? apiKey.trim() : undefined }, () =>
      s.orchestrator.handleStream(message, (delta) => send("delta", { text: delta }))
    );
    send("done", { sessionId: s.id, ...result, usage: getUsage() });
  } catch (err) {
    console.error("stream error:", err);
    send("error", { error: friendlyError(err).message });
  }
  res.end();
});

const PORT = Number(process.env.PORT) || 3001;
app.listen(PORT, () => {
  console.log(`🌐 Agent fleet API listening on http://localhost:${PORT}`);
  console.log(`   Workspaces: ${UPLOADS_ROOT}`);
});
