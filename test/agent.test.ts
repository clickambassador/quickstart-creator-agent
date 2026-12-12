// The wiring around the model: the options handed to the Agent SDK, and the MCP server the agent talks to, started
// as the agent starts it (stdio package) against the mock API. The model itself is not run here.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { SAMPLE_ID, startMock } from "../mock/server.mjs";
import { parseArgs, systemPrompt } from "../src/agent.ts";
import { createPolicy, hiddenTools, SERVER } from "../src/policy.ts";
import { agentOptions, DEFAULT_MODEL, mcpServer } from "../src/run.ts";

let mock: Awaited<ReturnType<typeof startMock>>;
before(async () => {
  mock = await startMock();
});
after(() => mock.close());
const env = () => ({
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  CLICKAMBASSADOR_API_KEY: "ca_cre_test",
  CLICKAMBASSADOR_BASE_URL: mock.url,
});

test("arguments: read-only unless --write; unknown options are an error", () => {
  assert.deepEqual(parseArgs(["fitness", "on", "TikTok"]), {
    niche: "fitness on TikTok",
    options: { audience: "creator", write: false, stdio: false },
  });
  assert.equal(parseArgs(["fitness", "--write", "--stdio"]).options.write, true);
  assert.throws(() => parseArgs(["fitness", "--fund"]), /Unknown option/);
  assert.throws(() => parseArgs(["--write"]), /Usage/);
  assert.match(systemPrompt(false), /read-only/);
  assert.doesNotMatch(systemPrompt(true), /read-only/);
});

test("agent options: only the Click Ambassador server, no built-in tools, no local settings, the latest model", () => {
  const options = agentOptions({ audience: "creator", log: () => {} }, "prompt", env());
  assert.equal(options.model, DEFAULT_MODEL);
  assert.deepEqual(options.tools, []);
  assert.deepEqual(options.settingSources, []);
  assert.equal(options.strictMcpConfig, true);
  assert.equal(options.permissionMode, "default");
  assert.deepEqual(Object.keys(options.mcpServers ?? {}), [SERVER]);
  assert.deepEqual(options.disallowedTools, hiddenTools({ audience: "creator" }));
  assert.deepEqual(mcpServer({ audience: "creator" }, { CLICKAMBASSADOR_API_KEY: "ca_cre_test" }), {
    type: "http",
    url: "https://clickambassador.com/api/mcp",
    headers: { Authorization: "Bearer ca_cre_test" },
    alwaysLoad: true,
  });
});

test("the permission handler lets through only what the hook approved", async () => {
  const options = agentOptions({ audience: "creator", log: () => {} }, "prompt", env());
  const hook = options.hooks?.PreToolUse?.[0]?.hooks[0];
  assert.ok(hook && options.canUseTool);
  const signal = new AbortController().signal;
  const pre = (tool_use_id: string, tool_name: string, tool_input: unknown) =>
    hook(
      {
        hook_event_name: "PreToolUse",
        tool_name,
        tool_input,
        tool_use_id,
        session_id: "s",
        transcript_path: "",
        cwd: "",
      } as never,
      tool_use_id,
      { signal },
    );
  const decisionOf = async (p: ReturnType<typeof pre>) => {
    const out = await p;
    return "hookSpecificOutput" in out && out.hookSpecificOutput?.hookEventName === "PreToolUse"
      ? out.hookSpecificOutput.permissionDecision
      : undefined;
  };
  const can = async (toolUseID: string) =>
    (await options.canUseTool?.("x", {}, { signal, toolUseID } as never))?.behavior;

  assert.equal(
    await decisionOf(pre("a", "mcp__clickambassador__creator_campaigns_join", { id: SAMPLE_ID, dry_run: true })),
    "allow",
  );
  assert.equal(await decisionOf(pre("b", "mcp__clickambassador__creator_campaigns_join", { id: SAMPLE_ID })), "deny");
  assert.equal(
    await decisionOf(pre("c", "mcp__clickambassador__creator_payouts_request", { amountCents: 100 })),
    "deny",
  );
  assert.equal(await decisionOf(pre("d", "Bash", { command: "curl example.com" })), "deny");
  assert.equal(await can("a"), "allow");
  assert.equal(await can("b"), "deny");
  assert.equal(await can("never-seen"), "deny");
});

test("the stdio server, started as the agent starts it: tools match the policy's names, a dry run is sent as one", async () => {
  const server = mcpServer({ audience: "creator", stdio: true }, env());
  assert.ok(server.type === "stdio" && server.args?.includes("--no-money"));
  const client = new Client({ name: "creator-agent-test", version: "0.1.0" });
  await client.connect(new StdioClientTransport({ command: server.command, args: server.args, env: server.env }));
  try {
    const { tools } = await client.listTools();
    const policy = createPolicy({ audience: "creator" });
    const names = tools.map((t) => `mcp__${SERVER}__${t.name}`);
    // Every tool the server offers is one the policy knows; a tool the policy would not know is refused anyway.
    assert.deepEqual(
      names.filter((n) =>
        /not a Click Ambassador tool/.test((policy.decide(n, {}) as { reason?: string }).reason ?? ""),
      ),
      [],
    );
    assert.ok(names.includes("mcp__clickambassador__marketplace_campaigns_search"));
    assert.ok(!names.includes("mcp__clickambassador__creator_payouts_request"), "--no-money on the server side too");
    const join = tools.find((t) => t.name === "creator_campaigns_join");
    assert.ok(join && "dry_run" in (join.inputSchema.properties ?? {}), "the join tool takes dry_run");

    const n = mock.calls.length;
    const result = await client.callTool({
      name: "creator_campaigns_join",
      arguments: { id: SAMPLE_ID, dry_run: true },
    });
    assert.equal(result.isError, false);
    const call = mock.calls.slice(n).find((c) => c.id === "creator.campaigns.join");
    assert.equal(call?.query.dry_run, "true");
    assert.equal(call?.headers.authorization, "Bearer ca_cre_test");
  } finally {
    await client.close();
  }
});
