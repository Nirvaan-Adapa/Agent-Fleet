import readline from "node:readline/promises";
import { runAgent } from "./core/loop.js";
import { ChatSession } from "./core/session.js";
import { runStructured } from "./core/structured.js";
import { connectFilesystemMcp, withMcp } from "./core/mcp.js";
import { makeCodebaseAgent, makeCodebaseReviewAgent } from "./agents/codebase-agent/config.js";
import { reviewSchema } from "./agents/codebase-agent/schemas.js";
import { makeResumeMatchAgent } from "./agents/resume-agent/config.js";
import { matchSchema } from "./agents/resume-agent/schemas.js";
import { makeDashboardAgent } from "./agents/dashboard-agent/config.js";
import { makeAnalyticsAgent } from "./agents/analytics-agent/config.js";
import { makeSupportAgent } from "./agents/support-agent/config.js";
import { withMemory } from "./core/memory.js";
import { Orchestrator } from "./orchestrator/orchestrator.js";

// For the CLI, the workspace is the project folder itself: codebase explores the
// project, and analytics/support/resume fall back to the bundled sample data.
const WS = process.cwd();

const args = process.argv.slice(2);
const [first, ...rest] = args;

if (!first) {
  console.error(
    'Usage:\n  npm start "a question"\n  npm start review "<topic>"\n  npm start chat [-- --mcp]\n  npm start match <resume-path> <job-description-path>\n  npm start dashboard\n  npm start analytics "<data question>"\n  npm start support\n  npm start assistant'
  );
  process.exit(1);
}

if (first === "chat") {
  const useMcp = rest.includes("--mcp");
  let config = makeCodebaseAgent(WS);
  let mcp;
  if (useMcp) {
    console.log("🔌 Connecting to filesystem MCP server (first run downloads it)...");
    mcp = await connectFilesystemMcp(WS);
    config = withMcp(config, mcp);
    console.log(`✅ Connected — ${mcp.tools.length} MCP tools added.\n`);
  }
  const session = new ChatSession(config);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log("💬 Chat mode — type 'exit' to quit.\n");
  while (true) {
    const q = await rl.question("you> ");
    if (q.trim().toLowerCase() === "exit") break;
    console.log("\nagent> " + (await session.ask(q)) + "\n");
  }
  rl.close();
  if (mcp) await mcp.close();
} else if (first === "review") {
  const target = rest.join(" ") || "the whole project";
  const review = await runStructured(makeCodebaseReviewAgent(WS), {
    outputToolName: "report_findings",
    schema: reviewSchema,
    userInput:
      `Review the code related to: "${target}". Investigate with the read-only ` +
      `tools, then call report_findings with your review.`,
  });
  console.log("\n=== Review (structured JSON) ===\n");
  console.log(JSON.stringify(review, null, 2));
} else if (first === "match") {
  const [resumePath, jobPath] = rest;
  if (!resumePath || !jobPath) {
    console.error("Usage: npm start match <resume-path> <job-description-path>");
    process.exit(1);
  }
  const result = await runStructured(makeResumeMatchAgent(WS), {
    outputToolName: "report_match",
    schema: matchSchema,
    userInput:
      `Read the resume at "${resumePath}" and the job description at "${jobPath}", ` +
      `compare them, then call report_match with your analysis.`,
  });
  console.log("\n=== Match (structured JSON) ===\n");
  console.log(JSON.stringify(result, null, 2));
} else if (first === "dashboard") {
  const session = new ChatSession(withMemory(makeDashboardAgent(WS), WS));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log(
    "📊 Dashboard assistant — try 'What should I focus on today?' or share a reflection. Type 'exit' to quit.\n"
  );
  while (true) {
    const q = await rl.question("you> ");
    if (q.trim().toLowerCase() === "exit") break;
    console.log("\nagent> " + (await session.ask(q)) + "\n");
  }
  rl.close();
} else if (first === "analytics") {
  const question = rest.join(" ");
  if (!question) {
    console.error('Usage: npm start analytics "your data question"');
    process.exit(1);
  }
  const answer = await runAgent(makeAnalyticsAgent(WS), question);
  console.log("\n=== Analytics ===\n" + answer + "\n");
} else if (first === "support") {
  const session = new ChatSession(makeSupportAgent(WS));
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log("🎧 Support agent — describe your issue. Type 'exit' to quit.\n");
  while (true) {
    const q = await rl.question("customer> ");
    if (q.trim().toLowerCase() === "exit") break;
    console.log("\nagent> " + (await session.ask(q)) + "\n");
  }
  rl.close();
} else if (first === "assistant") {
  const orch = new Orchestrator(WS);
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log(
    "🧭 Assistant — ask anything; I'll route to the right specialist. Type 'exit' to quit.\n"
  );
  while (true) {
    const q = await rl.question("you> ");
    if (q.trim().toLowerCase() === "exit") break;
    const { agent, reply, switched } = await orch.handle(q);
    if (switched) console.log(`  🔀 routed to: ${agent}`);
    console.log("\nagent> " + reply + "\n");
  }
  rl.close();
} else {
  const answer = await runAgent(makeCodebaseAgent(WS), args.join(" "));
  console.log("\n=== Answer ===\n" + answer + "\n");
}
