# Click Ambassador quickstart: a creator agent

[![CI](https://github.com/clickambassador/quickstart-creator-agent/actions/workflows/ci.yml/badge.svg)](https://github.com/clickambassador/quickstart-creator-agent/actions/workflows/ci.yml)

[Click Ambassador](https://clickambassador.com) is a creator-distribution marketplace: businesses run clipping campaigns
(paid per verified view) and ambassador campaigns (paid per referral outcome); creators join, publish, earn and get
paid. This is an autonomous agent for a creator, built on the
[Claude Agent SDK](https://code.claude.com/docs/en/agent-sdk) and the Click Ambassador MCP server. Give it your niche;
it

1. finds campaigns that match,
2. explains its picks,
3. applies to each **as a dry run** and tells you what the API answered,
4. reports your balance and latest earnings.

It is read-only by default. `--write` lets it really apply. It never requests a payout or moves money, whatever the
flags: that is decided in code ([`src/policy.ts`](src/policy.ts)), not by the model.

The business mirror is [quickstart-business-agent](https://github.com/clickambassador/quickstart-business-agent).

## What you need

- Node 20 or later.
- A personal creator token (`ca_cre_...`) in `CLICKAMBASSADOR_API_KEY`, with the scopes `profile:read`,
  `discovery:read`, `applications:write` and `earnings:read`, and **without** `money:write`. Create it at
  <https://clickambassador.com/developers>.
- Anthropic credentials for the model: `ANTHROPIC_API_KEY` from <https://platform.claude.com>. The agent uses
  `claude-opus-5-5`; set `CLICKAMBASSADOR_AGENT_MODEL` to use another model. A run costs model tokens.
- Nothing for `npm test`.

## Install

```sh
git clone https://github.com/clickambassador/quickstart-creator-agent && cd quickstart-creator-agent
npm install
```

## 60 seconds as a creator

```sh
export CLICKAMBASSADOR_API_KEY=ca_cre_...
export ANTHROPIC_API_KEY=sk-ant-...

npm run agent -- "fitness and home workouts on TikTok"            # read-only: searches, dry-runs, reports
npm run agent -- "fitness and home workouts on TikTok" --write    # may really apply to its picks
npm run agent -- "fitness and home workouts on TikTok" --stdio    # the local MCP package instead of the hosted server
```

You see every tool call as it happens, `>` for allowed and `x` for refused, then the report:

```
Creator agent: read-only (dry runs only); money operations are off.

  > me_get {}
  > profile_get {}
  > marketplace_campaigns_search {"q":"fitness","platform":"tiktok"}
  > creator_campaigns_get {"id":"3f2a8c1e-..."}
  > creator_campaigns_join {"id":"3f2a8c1e-...","dry_run":true}
  > creator_balance_get {}
  > creator_ledger_list {"limit":10}
Picks: ...
```

## 60 seconds as a business

This agent refuses every business operation. Use
[quickstart-business-agent](https://github.com/clickambassador/quickstart-business-agent): the same wiring with an
organization token (`ca_org_...`), where publishing and funding sit behind their own flags and a spend cap.

## How it is wired

[`src/run.ts`](src/run.ts) is the whole integration, about a hundred lines:

```ts
import { query } from "@anthropic-ai/claude-agent-sdk";

query({
  prompt: "My niche: fitness on TikTok",
  options: {
    model: "claude-opus-5-5",
    systemPrompt,
    mcpServers: {
      clickambassador: {
        type: "http",
        url: "https://clickambassador.com/api/mcp",
        headers: { Authorization: `Bearer ${process.env.CLICKAMBASSADOR_API_KEY}` },
      },
    },
    strictMcpConfig: true,   // only this server
    settingSources: [],      // no local settings, hooks or CLAUDE.md
    tools: [],               // no built-in tools: no shell, no files, no web
    disallowedTools,         // the tools the flags rule out are not even shown to the model
    hooks: { PreToolUse },   // the policy sees every tool call before it runs
    canUseTool,              // and only what the policy approved gets through
  },
});
```

- **Hosted MCP server by default**: `https://clickambassador.com/api/mcp`, Streamable HTTP, Bearer token. One tool per
  API operation, named after the operation with underscores.
- **`--stdio` as the fallback**: the [`@clickambassador/mcp`](https://www.npmjs.com/package/@clickambassador/mcp)
  package on your machine, started with `--audience creator --no-money`, so money tools are also missing on the
  server side. Use it when the hosted endpoint is not reachable from where you run.

## Safety: what the agent can do

| Run | The agent can |
| --- | --- |
| default | Read (profile, marketplace, campaigns, balance, ledger), and call the three creator operations that have a dry run with `dry_run: true`: `creator_campaigns_join`, `creator_invitations_accept`, `creator_publications_submit`. |
| `--write` | Also change things for real: apply to campaigns, update the profile, send messages. |
| always refused | Anything that moves money (`creator_payouts_request`, even as a dry run), anything destructive (withdrawing, deleting), creating or revoking API tokens, every business operation, and every tool that is not Click Ambassador's. |

Three locks, each enough without the others:

1. **The policy** ([`src/policy.ts`](src/policy.ts)) decides every tool call from the operation's flags in the API
   document (`mutates`, `moneyMovement`, `destructive`, dry-run support) and the call's input. A refused call never
   reaches the API; the agent is told why and reports it.
2. **The token.** Without `money:write` the API refuses money movement whatever any client sends. Give the agent a
   token with only the scopes above.
3. **Dry run first.** The prompt tells the agent to dry-run before it applies, and without `--write` a dry run is all
   the policy lets through.

Mutating calls carry an Idempotency-Key (the MCP server generates one), so a retried step does not apply twice.

## Change it

- The task and the tone: `systemPrompt` in [`src/agent.ts`](src/agent.ts).
- What is allowed: [`src/policy.ts`](src/policy.ts). Every rule has a test in [`test/policy.test.ts`](test/policy.test.ts);
  change them together.
- Run it on a schedule or behind your own UI: call `run(task, systemPrompt, options)` from [`src/run.ts`](src/run.ts);
  it returns the final report.

## What is tested, and what is not

CI runs on every push with no token and no model. It lints, type-checks and tests:

- every rule of the policy;
- the options handed to the Agent SDK (one server, no built-in tools, no local settings, the hook and the permission
  handler agreeing);
- the MCP server exactly as the agent starts it with `--stdio`, against a mock API built from the OpenAPI document
  ([`mock/server.mjs`](mock/server.mjs)): its tool names are the ones the policy knows, and a dry run reaches the API
  as `dry_run=true` with the token.

Once, by hand, the whole agent was run with the real model against that mock over `--stdio`: it searched, dry-ran the
join, reported the earnings, and a real join without `--write` was refused before it reached the API. **It has not
been run against production with a real creator token, and not through the hosted MCP endpoint** (which needs one):
the hosted configuration follows the Agent SDK's documented `http` server form and the endpoint's documented Bearer
auth. Your first run is the real end-to-end check; start without `--write`.

## How the API behaves

- **Auth.** A Bearer token in `CLICKAMBASSADOR_API_KEY`. An organization token (`ca_org_...`) acts as one member inside
  one organization and reaches the business operations; a personal creator token (`ca_cre_...`) acts as one creator.
  Create one at <https://clickambassador.com/developers>, or with `ca login` (device login, nothing to paste). Each
  operation needs a scope; give a token only the scopes the job needs. `CLICKAMBASSADOR_BASE_URL` points the client
  somewhere else (the mock in this repo, for one).
- **Errors.** `{ "error": { "code", "message", "details"? } }` with the codes `unauthorized` (401), `forbidden` (403),
  `not_found` (404), `conflict` (409), `invalid` (422, with a `details` entry per field), `rate_limited` (429),
  `unsupported` (501) and `internal` (5xx). The SDKs raise one typed error per code.
- **Pagination.** Lists answer `{ data, pagination }`. The SDK helpers walk every page; the CLI does with `--all`.
- **Idempotency.** Every mutating call carries an `Idempotency-Key` (the SDKs, the CLI and the MCP server generate one
  unless you pass yours). The first answer is replayed for 24 hours; the same key with a different request is a 409.
  Only reads and calls with a key are retried automatically.
- **Dry run.** Most business operations that change something take `dry_run` (`campaigns.create`, `campaigns.update`,
  `campaigns.publish`, `campaigns.fund`, `orders.place`, ...), and four creator ones: `creator.campaigns.join`,
  `creator.invitations.accept`, `creator.publications.submit`, `creator.payouts.request`.
  A dry run validates and answers as the real call would (HTTP 200, `X-Dry-Run: true`) and changes nothing.
- **Money safety.** Money is integer cents next to a currency, never a float. Operations that move money also need the
  `money:write` scope, which no token has unless you ask for it, and count against the token's optional daily spending
  cap. Nothing in this repository moves money unless you pass a flag that says so.
- **Rate limit.** 600 requests a minute per token, with `RateLimit-*` headers and a 429 with `Retry-After`.

## Versioning

This quickstart follows semver and is at 0.1.0. It was written against version 1.0.0 of the API document (206
operations); the snapshot is in [`openapi/openapi.json`](openapi/openapi.json), and a daily workflow opens a pull
request when the live document changes. Releases carry a source archive with a build-provenance attestation:

```sh
gh attestation verify quickstart-creator-agent-0.1.0.tar.gz --repo clickambassador/quickstart-creator-agent
```

## Links

- Developer docs: <https://clickambassador.com/developers> · API reference: <https://clickambassador.com/developers/api>
- OpenAPI document: <https://clickambassador.com/api/v1/openapi.json> · for agents: <https://clickambassador.com/llms.txt>
- SDKs, CLI and MCP server: <https://github.com/clickambassador>
- Security reports: security@clickambassador.com ([SECURITY.md](SECURITY.md)) · License: [MIT](LICENSE)
