// What the agent may do, decided in code and not by the model. Every tool call passes through `decide` before it
// runs; tools that could never be allowed under the flags are also removed from what the model sees.
//
// The rules, for an operation of the Click Ambassador API (flags from the API document, via @clickambassador/sdk/spec):
//   1. Reads are allowed.
//   2. A call with dry_run: true is allowed where the operation supports it and moves no money: it changes nothing.
//   3. Anything else that changes something needs --write. Publishing a campaign needs --publish instead.
//   4. Money: only campaigns.fund, only with --fund and --spend-cap, and never past the cap in total. Every other
//      money-moving operation is always refused, as is funding for a creator.
//   5. Destructive operations and creating or revoking API tokens are always refused, as is whatever the agent's
//      own `refuse` list names.
import { OPERATION_SPECS, type OperationSpec } from "@clickambassador/sdk/spec";

export const SERVER = "clickambassador";
export const toolName = (id: string) => `mcp__${SERVER}__${id.replaceAll(".", "_")}`;

export interface Flags {
  audience: "business" | "creator";
  /** Allow operations that change something (never money, never destructive). */
  write?: boolean;
  /** Business: allow campaigns.publish for real. */
  publish?: boolean;
  /** Business: allow campaigns.fund, up to spendCapCents in total for this run. */
  fund?: boolean;
  spendCapCents?: number;
  /** Operation ids this agent refuses whatever the other flags say. */
  refuse?: string[];
}

export type Decision = { allow: true } | { allow: false; reason: string };
const no = (reason: string): Decision => ({ allow: false, reason });
const yes: Decision = { allow: true };

const byTool = new Map(OPERATION_SPECS.map((op) => [toolName(op.id), op]));
const forAudience = (op: OperationSpec, flags: Flags) => op.audience === "any" || op.audience === flags.audience;
const canFund = (op: OperationSpec, flags: Flags) =>
  op.id === "campaigns.fund" &&
  flags.audience === "business" &&
  flags.fund === true &&
  Number.isInteger(flags.spendCapCents) &&
  (flags.spendCapCents ?? 0) > 0;

/** Whether no input at all could make this operation allowed: such tools are hidden from the model. */
function never(op: OperationSpec, flags: Flags): string | undefined {
  if (!forAudience(op, flags)) return `${op.id} is not a ${flags.audience} operation`;
  if (flags.refuse?.includes(op.id)) return `${op.id} is something this agent leaves to you`;
  if (op.moneyMovement && !canFund(op, flags))
    return op.id === "campaigns.fund" && flags.audience === "business"
      ? "funding is off: it needs --fund and --spend-cap <cents>"
      : `${op.id} moves money, which this agent never does`;
  if (op.destructive) return `${op.id} is destructive, which this agent never does`;
  if (op.area === "tokens" && op.mutates) return "this agent does not create or revoke API tokens";
  if (op.mutates && !op.dryRun && !flags.write) return `${op.id} changes something: it needs --write`;
  return undefined;
}

/** The tools the model must not even see under these flags. */
export const hiddenTools = (flags: Flags) =>
  OPERATION_SPECS.filter((op) => never(op, flags)).map((op) => toolName(op.id));

/** A policy for one run. It remembers what it has let the agent fund, to hold the spend cap. */
export function createPolicy(flags: Flags) {
  let fundedCents = 0;
  return {
    get fundedCents() {
      return fundedCents;
    },
    decide(tool: string, input: unknown): Decision {
      const op = byTool.get(tool);
      if (!op) return no(`${tool} is not a Click Ambassador tool this agent knows`);
      const refused = never(op, flags);
      if (refused) return no(refused);
      if (!op.mutates) return yes;

      const args = (input ?? {}) as Record<string, unknown>;
      const dryRun = op.dryRun && args.dry_run === true;
      if (op.moneyMovement) {
        // Only campaigns.fund reaches here, with --fund and a cap. A dry run starts no payment.
        if (dryRun) return yes;
        const amount = args.amountCents;
        if (typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0)
          return no("amountCents must be a positive integer of cents");
        const cap = flags.spendCapCents ?? 0;
        if (fundedCents + amount > cap)
          return no(
            `funding ${amount} cents would pass the spend cap of ${cap} cents (${fundedCents} already funded in this run)`,
          );
        fundedCents += amount; // counted when allowed, so a failed payment still uses up the cap: the safe side
        return yes;
      }
      if (dryRun) return yes;
      if (op.id === "campaigns.publish")
        return flags.publish ? yes : no("publishing for real needs --publish; call it with dry_run: true instead");
      if (!flags.write) return no(`${op.id} for real needs --write; call it with dry_run: true instead`);
      return yes;
    },
  };
}

export type Policy = ReturnType<typeof createPolicy>;
