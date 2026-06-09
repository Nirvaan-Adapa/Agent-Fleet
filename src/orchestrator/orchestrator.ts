import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { classify } from "./classify.js";
import { ROUTABLE, type AgentHandler } from "./agents.js";

export interface RouteResult {
  agent: string; // which agent handled it
  reply: string; // the agent's response
  switched: boolean; // true if this changed the active agent
}

interface Snapshot {
  activeAgent: string | null;
  histories: Record<string, Anthropic.MessageParam[]>;
}

/**
 * The multi-agent orchestrator. Holds the active agent + a cache of per-agent
 * handlers (so stateful agents keep their session across turns = handoff), and
 * persists the transcript to the workspace so it survives a server restart.
 */
export class Orchestrator {
  private activeAgent: string | null = null;
  private handlers = new Map<string, AgentHandler>();
  private saved: Snapshot;

  constructor(private workspace: string) {
    this.saved = this.load();
    this.activeAgent = this.saved.activeAgent;
  }

  private snapshotPath(): string {
    return path.join(this.workspace, ".transcript.json");
  }

  private load(): Snapshot {
    try {
      const p = this.snapshotPath();
      if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, "utf-8")) as Snapshot;
    } catch {
      // ignore a corrupt/missing snapshot
    }
    return { activeAgent: null, histories: {} };
  }

  private persist(): void {
    const histories: Record<string, Anthropic.MessageParam[]> = {};
    for (const [name, h] of this.handlers) {
      if (h.getHistory) histories[name] = h.getHistory();
    }
    try {
      fs.mkdirSync(this.workspace, { recursive: true });
      fs.writeFileSync(this.snapshotPath(), JSON.stringify({ activeAgent: this.activeAgent, histories }));
    } catch {
      // best-effort persistence
    }
  }

  // Lazily creates and CACHES one handler per agent, seeding it with any saved
  // history. Reusing the cached handler preserves state across turns (handoff).
  private getHandler(name: string): AgentHandler {
    if (!this.handlers.has(name)) {
      const handler = ROUTABLE[name].createHandler(this.workspace);
      const savedHistory = this.saved.histories[name];
      if (savedHistory && handler.restore) handler.restore(savedHistory);
      this.handlers.set(name, handler);
    }
    return this.handlers.get(name)!;
  }

  async handle(message: string): Promise<RouteResult> {
    const chosen = await classify(message, this.activeAgent);
    const switched = chosen !== this.activeAgent;
    this.activeAgent = chosen;
    const handler = this.getHandler(chosen);
    const reply = await handler.ask(message);
    this.persist(); // save transcript after every turn
    return { agent: chosen, reply, switched };
  }

  // Streaming variant: same routing, but forwards text deltas via onText.
  async handleStream(message: string, onText: (delta: string) => void): Promise<RouteResult> {
    const chosen = await classify(message, this.activeAgent);
    const switched = chosen !== this.activeAgent;
    this.activeAgent = chosen;
    const handler = this.getHandler(chosen);
    const reply = handler.askStream
      ? await handler.askStream(message, onText)
      : await handler.ask(message); // one-shot agents (resume) don't stream
    this.persist();
    return { agent: chosen, reply, switched };
  }
}
