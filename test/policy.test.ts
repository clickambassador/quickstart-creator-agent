// The policy is the safety of this agent, so every rule has a test. No model, no network.
import assert from "node:assert/strict";
import { test } from "node:test";
import { OPERATION_SPECS } from "@clickambassador/sdk/spec";
import { createPolicy, type Flags, hiddenTools, toolName } from "../src/policy.ts";

const t = toolName;
const allowed = (flags: Flags, id: string, input: unknown = {}) => createPolicy(flags).decide(t(id), input).allow;
const creator: Flags = { audience: "creator" };
const business: Flags = { audience: "business" };
const ID = "3f2a8c1e-5b7d-4e9a-8c1b-2d3e4f5a6b7c";

test("tool names are the hosted server's: mcp__clickambassador__<operation id with underscores>", () => {
  assert.equal(t("creator.campaigns.join"), "mcp__clickambassador__creator_campaigns_join");
});

test("read-only by default: reads and dry runs pass, real changes do not", () => {
  assert.ok(allowed(creator, "me.get"));
  assert.ok(allowed(creator, "marketplace.campaigns.search", { q: "fitness" }));
  assert.ok(allowed(creator, "creator.ledger.list"));
  assert.ok(allowed(creator, "creator.campaigns.join", { id: ID, dry_run: true }));
  assert.ok(!allowed(creator, "creator.campaigns.join", { id: ID }));
  assert.ok(!allowed(creator, "creator.campaigns.join", { id: ID, dry_run: false }));
  assert.ok(!allowed(creator, "creator.campaigns.join", { id: ID, dry_run: "true" }), "only the boolean counts");
  assert.ok(!allowed(creator, "profile.update", { bio: "x" }));
  assert.ok(
    !allowed(creator, "profile.update", { bio: "x", dry_run: true }),
    "dry_run means nothing where the API has none",
  );
});

test("--write allows changes, but never money, destructive operations or tokens", () => {
  const flags: Flags = { audience: "creator", write: true };
  assert.ok(allowed(flags, "creator.campaigns.join", { id: ID }));
  assert.ok(allowed(flags, "profile.update", { bio: "x" }));
  for (const op of OPERATION_SPECS.filter(
    (o) => o.moneyMovement || o.destructive || (o.area === "tokens" && o.mutates),
  )) {
    assert.ok(!allowed(flags, op.id, {}), op.id);
    assert.ok(!allowed(flags, op.id, { dry_run: true, amountCents: 100 }), `${op.id} as a dry run`);
    assert.ok(
      !allowed({ audience: "business", write: true, publish: true }, op.id, { dry_run: true, amountCents: 100 }),
      `${op.id} for a business`,
    );
  }
});

test("the other side's tools and unknown tools are refused", () => {
  assert.ok(!allowed(creator, "campaigns.list"));
  assert.ok(!allowed(business, "creator.campaigns.join", { id: ID, dry_run: true }));
  assert.ok(!createPolicy(creator).decide("Bash", { command: "ls" }).allow);
  assert.ok(!createPolicy(creator).decide("mcp__other__me_get", {}).allow);
  assert.ok(!createPolicy(creator).decide("mcp__clickambassador__made_up", {}).allow);
});

test("business: publishing needs --publish, whatever --write says", () => {
  assert.ok(allowed(business, "campaigns.publish", { id: ID, dry_run: true }));
  assert.ok(!allowed({ ...business, write: true }, "campaigns.publish", { id: ID }));
  assert.ok(allowed({ ...business, publish: true }, "campaigns.publish", { id: ID }));
  assert.ok(!allowed(business, "campaigns.create", { name: "x", type: "clipping" }));
  assert.ok(allowed({ ...business, write: true }, "campaigns.create", { name: "x", type: "clipping" }));
});

test("business: funding needs --fund and a cap, and the cap holds across calls", () => {
  const fund = (flags: Flags, input: unknown) => allowed(flags, "campaigns.fund", input);
  assert.ok(!fund({ ...business, write: true, publish: true }, { id: ID, amountCents: 100 }));
  assert.ok(!fund({ ...business, fund: true }, { id: ID, amountCents: 100 }), "no cap");
  assert.ok(!fund({ ...business, fund: true, spendCapCents: 0 }, { id: ID, amountCents: 100 }));
  assert.ok(
    !fund({ ...business, fund: true, spendCapCents: 100.5 }, { id: ID, amountCents: 100 }),
    "a cap in float cents",
  );
  assert.ok(!fund({ audience: "creator", fund: true, spendCapCents: 1000 }, { id: ID, amountCents: 100 }));

  const policy = createPolicy({ ...business, fund: true, spendCapCents: 1000 });
  const decide = (input: unknown) => policy.decide(t("campaigns.fund"), input).allow;
  assert.ok(decide({ id: ID, amountCents: 5000, dry_run: true }), "a dry run starts no payment");
  assert.equal(policy.fundedCents, 0);
  assert.ok(!decide({ id: ID, amountCents: 1001 }));
  assert.ok(!decide({ id: ID, amountCents: 10.5 }), "float cents");
  assert.ok(!decide({ id: ID, amountCents: "600" }));
  assert.ok(!decide({ id: ID, amountCents: -5 }));
  assert.ok(!decide({ id: ID }));
  assert.ok(decide({ id: ID, amountCents: 600 }));
  assert.ok(!decide({ id: ID, amountCents: 401 }), "600 + 401 passes the cap");
  assert.ok(decide({ id: ID, amountCents: 400 }));
  assert.equal(policy.fundedCents, 1000);
  assert.ok(!decide({ id: ID, amountCents: 1 }));
  assert.ok(!policy.decide(t("orders.place"), { dry_run: true }).allow, "no other money operation, even with --fund");
});

test("hidden tools: the model never sees what the flags rule out", () => {
  const hidden = new Set(hiddenTools(creator));
  assert.ok(
    hidden.has(t("creator.payouts.request")) && hidden.has(t("campaigns.list")) && hidden.has(t("profile.update")),
  );
  assert.ok(!hidden.has(t("creator.campaigns.join")), "dry-runnable, so visible in read-only mode");
  assert.ok(!hidden.has(t("marketplace.campaigns.search")));
  // Hidden means refused for any input; and with every flag on, money other than campaigns.fund is still hidden.
  for (const tool of hidden) assert.ok(!createPolicy(creator).decide(tool, { dry_run: true }).allow, tool);
  const all = new Set(hiddenTools({ audience: "business", write: true, publish: true, fund: true, spendCapCents: 1 }));
  assert.ok(all.has(t("orders.place")) && all.has(t("campaigns.refund")) && !all.has(t("campaigns.fund")));
});
