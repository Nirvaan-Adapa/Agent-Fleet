# 🤖 Agent Fleet

A multi-agent AI system built on the Claude API: **five specialist agents** behind a single **orchestrator** that routes each request to the right one — wrapped in a React web app where users bring their own data (resumes, datasets, codebases) and their own API key.

Built as a hands-on tour of production agent engineering: the agent loop, tool use, structured output, error handling, memory, MCP, prompt caching, code-enforced safety guardrails, and multi-agent orchestration.

---

## What it does

| Agent | Does | Highlights |
|-------|------|-----------|
| 💻 **Codebase** | Explores & explains an uploaded codebase, reviews code | search → read → cite, structured review |
| 📄 **Resume** | Matches a resume against a job description | scored, schema-validated JSON output |
| 📊 **Analytics** | Answers questions over an orders dataset | **exact** stats computed in code, not by the LLM |
| 🗓️ **Dashboard** | Plans your day from sleep/tasks/calendar | multi-source reasoning + a write tool (reflections) |
| 🎧 **Support** | Handles refunds with real guardrails | **code-enforced** verify-before-refund, escalation, injection-resistant |

An **orchestrator** classifies each message (cheap Haiku call) and routes it — *delegating* to one-shot agents or *handing off* to stateful ones (e.g. support keeps its verification state across turns).

## Bring your own data

Every agent works out-of-the-box on bundled sample data, and **all five** switch to your data the moment you upload it (mid-session uploads apply on the very next message). Filenames are how agents find their data:

| Agent | Upload | Notes |
|-------|--------|-------|
| 💻 Codebase | any code/text files | explores whatever you upload |
| 📄 Resume | anything named `*resume*`/`*cv*` + `*job*`/`*jd*` | PDF supported; JD can be pasted in the UI |
| 📊 Analytics | `orders.json` or `orders.xlsx` | schema is derived from *your* columns |
| 🎧 Support | `orders.json` + `customers.json` | refund log replays, so refund state survives restarts |
| 🗓️ Dashboard | `sleep.json`, `tasks.json`, `calendar.json` | any subset — the rest falls back to samples |

## Architecture

```
React UI ── chat · streaming · upload (PDF/Excel/paste) · BYOK · cost meter
   │
Express API ── sessions · SSE streaming · per-session workspaces · spend cap
   │
Orchestrator ── classify → route → handoff / delegate
   │
5 Agents ── each = config (prompt + tools + safety rules) as data
   │
core/ runtime ── loop · memory+compaction · structured output · caching · retry · MCP
```

The core idea: **an agent is just `core` + a config.** All five agents share one runtime; adding a sixth is one new config file.

## Tech

TypeScript · Node · Express · React (Vite) · `@anthropic-ai/sdk` · `@modelcontextprotocol/sdk` · Zod

## Run it locally

Prereqs: Node 18+, an Anthropic API key.

```bash
# 1. backend
npm install
echo "ANTHROPIC_API_KEY=sk-ant-..." > .env
npm run serve            # API on http://localhost:3001

# 2. frontend (separate terminal)
cd web
npm install
npm run dev              # UI on http://localhost:5173
```

### CLI (no web app)
```bash
npm start "What does this project do?"   # codebase Q&A
npm start assistant                      # the orchestrator (routes to any agent)
npm start review "the agent loop"        # structured code review
npm start analytics "total revenue?"     # data analytics
npm start support                        # customer support (guardrails)
npm run eval                             # the evals + safety/injection suite
```

## Concepts demonstrated

- **Agentic loop** — model decides, code executes
- **Tool use** — schema + executor split; descriptions drive selection
- **Structured output** — output tool + Zod validation-retry + `tool_choice`
- **Error handling** — tool errors fed back; transient-only API retry w/ backoff
- **Context management** — history trimming + summarize-on-trim compaction
- **Prompt caching** — cache the static tools/system prefix (cost + rate limits)
- **MCP** — connect external tool servers, gated to read-only
- **Safety** — guardrails enforced in *code*, not the prompt (prompt-injection resistant)
- **Multi-agent** — routing, handoff, and agent-as-tool delegation
- **Productionization** — per-session isolation, BYOK, spend cap, streaming, persistence

## Deploy

See [`DEPLOY.md`](./DEPLOY.md) — backend to Render, frontend to Vercel.

---

*Built while studying for the Claude AI Architect certification.*
