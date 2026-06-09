import type { AgentConfig } from "./core/types.js";
import { makeCodebaseAgent } from "./agents/codebase-agent/config.js";
import { makeResumeMatchAgent } from "./agents/resume-agent/config.js";
import { makeDashboardAgent } from "./agents/dashboard-agent/config.js";
import { makeAnalyticsAgent } from "./agents/analytics-agent/config.js";
import { makeSupportAgent } from "./agents/support-agent/config.js";

/**
 * The fleet directory: every agent, by name. Each entry is now a FACTORY that
 * takes a session workspace (so the same agent can serve many users on their own
 * data). The orchestrator uses this same idea to dispatch per session.
 */
export const registry: Record<string, (workspace: string) => AgentConfig> = {
  codebase: makeCodebaseAgent,
  resume: makeResumeMatchAgent,
  dashboard: makeDashboardAgent,
  analytics: makeAnalyticsAgent,
  support: makeSupportAgent,
};
