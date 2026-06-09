import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type Anthropic from "@anthropic-ai/sdk";
import type { AgentConfig } from "./types.js";

// SAFETY GATE: the filesystem server also exposes write_file/edit_file/move_file/
// create_directory. We deliberately expose ONLY read-only tools. This allowlist
// is our control point — the server doesn't decide what's exposed, we do.
const READ_ONLY_TOOLS = new Set(["directory_tree", "get_file_info", "read_text_file"]);

export interface McpConnection {
  tools: Anthropic.Tool[];
  callTool(name: string, input: any): Promise<string>;
  close(): Promise<void>;
}

export async function connectFilesystemMcp(rootDir: string): Promise<McpConnection> {
  const transport = new StdioClientTransport({
    command: "npx",
    args: ["-y", "@modelcontextprotocol/server-filesystem", rootDir],
  });
  const client = new Client({ name: "agent-fleet", version: "1.0.0" });
  await client.connect(transport);

  const { tools: mcpTools } = await client.listTools();
  const tools: Anthropic.Tool[] = mcpTools
    .filter((t) => READ_ONLY_TOOLS.has(t.name))
    .map((t) => {
      const { $schema, ...input_schema } = (t.inputSchema ?? {}) as any;
      return { name: t.name, description: t.description ?? "", input_schema };
    });

  async function callTool(name: string, input: any): Promise<string> {
    const result: any = await client.callTool({ name, arguments: input });
    return (result.content ?? [])
      .map((c: any) => (c.type === "text" ? c.text : JSON.stringify(c)))
      .join("\n");
  }

  return { tools, callTool, close: () => client.close() };
}

/**
 * Composes an MCP connection INTO an agent config: appends the server's tools
 * and wraps executeTool so MCP tool names route out to the server while local
 * tool names stay local. The core runtime never needs to know MCP exists — it
 * just sees a config with more tools and a smarter executor.
 */
export function withMcp(config: AgentConfig, mcp: McpConnection): AgentConfig {
  const localNames = new Set(config.tools.map((t) => t.name));
  return {
    ...config,
    tools: [...config.tools, ...mcp.tools],
    executeTool: (name, input) =>
      localNames.has(name) ? config.executeTool(name, input) : mcp.callTool(name, input),
  };
}
