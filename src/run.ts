// The Claude Agent SDK wiring, shared by this agent's entry point: one MCP server (Click Ambassador), no built-in
// tools, no local settings, and the policy in front of every tool call.
import { type Options, query } from "@anthropic-ai/claude-agent-sdk";
import { createPolicy, type Flags, hiddenTools, SERVER } from "./policy.js";

export const DEFAULT_MODEL = "claude-opus-5-5";

export interface RunOptions extends Flags {
  /** Use the local stdio package (@clickambassador/mcp) instead of the hosted server. */
  stdio?: boolean;
  model?: string;
  maxTurns?: number;
  /** Where progress goes. Default: the console. */
  log?: (line: string) => void;
}

/** The Click Ambassador MCP server: hosted (Streamable HTTP, Bearer token) or the stdio package. */
export function mcpServer(
  options: RunOptions,
  env: NodeJS.ProcessEnv = process.env,
): NonNullable<Options["mcpServers"]>[string] {
  const token = env.CLICKAMBASSADOR_API_KEY ?? "";
  const baseUrl = env.CLICKAMBASSADOR_BASE_URL || "https://clickambassador.com";
  if (options.stdio)
    return {
      type: "stdio",
      command: "npx",
      // --no-money is a second lock on the server side, unless this run may fund.
      args: ["-y", "@clickambassador/mcp", "--audience", options.audience, ...(options.fund ? [] : ["--no-money"])],
      env: {
        PATH: env.PATH ?? "",
        HOME: env.HOME ?? "",
        CLICKAMBASSADOR_API_KEY: token,
        CLICKAMBASSADOR_BASE_URL: baseUrl,
      },
      alwaysLoad: true,
    };
  return { type: "http", url: `${baseUrl}/api/mcp`, headers: { Authorization: `Bearer ${token}` }, alwaysLoad: true };
}

/** The options handed to the Agent SDK. Separate from `run` so tests can check them without a model. */
export function agentOptions(options: RunOptions, systemPrompt: string, env: NodeJS.ProcessEnv = process.env): Options {
  const policy = createPolicy(options);
  const approved = new Set<string>();
  const log = options.log ?? console.log;
  const check = (tool: string, input: unknown) => {
    const decision = policy.decide(tool, input);
    log(
      `  ${decision.allow ? ">" : "x"} ${tool.replace(`mcp__${SERVER}__`, "")} ${JSON.stringify(input ?? {}).slice(0, 160)}${decision.allow ? "" : `  (refused: ${decision.reason})`}`,
    );
    return decision;
  };
  return {
    model: options.model ?? env.CLICKAMBASSADOR_AGENT_MODEL ?? DEFAULT_MODEL,
    systemPrompt,
    maxTurns: options.maxTurns ?? 40,
    mcpServers: { [SERVER]: mcpServer(options, env) },
    strictMcpConfig: true, // only the server above, whatever is configured on this machine
    settingSources: [], // no local Claude Code settings, hooks or CLAUDE.md
    tools: [], // no built-in tools: no shell, no files, no web
    disallowedTools: hiddenTools(options),
    permissionMode: "default",
    // The policy runs as a hook, which sees every tool call before it runs. The permission handler then only lets
    // through what the hook approved, so a call the hook never saw is refused.
    hooks: {
      PreToolUse: [
        {
          hooks: [
            async (input) => {
              if (input.hook_event_name !== "PreToolUse") return {};
              const decision = check(input.tool_name, input.tool_input);
              if (decision.allow) approved.add(input.tool_use_id);
              return {
                hookSpecificOutput: {
                  hookEventName: "PreToolUse",
                  permissionDecision: decision.allow ? "allow" : "deny",
                  ...(decision.allow ? {} : { permissionDecisionReason: decision.reason }),
                },
              };
            },
          ],
        },
      ],
    },
    canUseTool: async (_tool, _input, { toolUseID }) =>
      approved.has(toolUseID)
        ? { behavior: "allow" }
        : { behavior: "deny", message: "Not approved by this agent's policy" },
  };
}

/** Runs the agent on one task and returns its final answer. */
export async function run(task: string, systemPrompt: string, options: RunOptions): Promise<string> {
  const log = options.log ?? console.log;
  if (!process.env.CLICKAMBASSADOR_API_KEY)
    throw new Error("Set CLICKAMBASSADOR_API_KEY to your Click Ambassador token");
  for await (const message of query({ prompt: task, options: agentOptions(options, systemPrompt) })) {
    if (message.type === "system" && message.subtype === "init") {
      const server = message.mcp_servers.find((s) => s.name === SERVER);
      if (server?.status !== "connected")
        throw new Error(
          `The Click Ambassador MCP server is ${server?.status ?? "missing"}. Check the token, or try --stdio.`,
        );
    } else if (message.type === "assistant") {
      for (const block of message.message.content)
        if (block.type === "text" && block.text.trim()) log(block.text.trim());
    } else if (message.type === "result") {
      if (message.subtype === "success") return message.result;
      throw new Error(`The agent stopped: ${message.subtype}`);
    }
  }
  throw new Error("The agent ended without a result");
}
