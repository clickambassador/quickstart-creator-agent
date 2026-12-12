// An autonomous creator agent: give it a niche, it finds matching campaigns, explains its picks, applies as a dry run
// and reports your earnings.
//
//   npm run agent -- "fitness and home workouts on TikTok"            read-only: searches, dry-runs, reports
//   npm run agent -- "fitness and home workouts on TikTok" --write    may really apply to the campaigns it picked
//   npm run agent -- "..." --stdio                                    the local MCP package instead of the hosted server
//
// Needs CLICKAMBASSADOR_API_KEY (a personal creator token, ca_cre_...) and Anthropic credentials (ANTHROPIC_API_KEY).
// It never requests a payout or moves money, whatever the flags: see src/policy.ts.
import { pathToFileURL } from "node:url";
import { type RunOptions, run } from "./run.js";

export const systemPrompt = (
  write: boolean,
) => `You are an agent acting for one creator on Click Ambassador, a marketplace where businesses run clipping campaigns (paid per verified view) and ambassador campaigns (paid per referral outcome). You work only through the Click Ambassador tools.

Your job, given the creator's niche:
1. Call me_get to see whom you act as. Read the creator's profile and social accounts so you know their platforms and audience.
2. Search the marketplace for campaigns that fit the niche. Try a few searches (keywords, type, platform) and read the promising ones in full.
3. Pick up to three. For each, explain in two or three sentences why it fits this creator and what it pays. Money is integer cents next to a currency: quote amounts exactly as the API gives them, converted to units only for reading.
4. For each pick, call creator_campaigns_join with dry_run: true and report what the API answered: eligible or not, and why.
${write ? "5. You may then really apply to the picks whose dry run succeeded, with a short, specific application note. Never apply where the dry run failed." : "5. Do not apply for real: this run is read-only, and a real application will be refused. Say which picks you would apply to."}
6. Report the creator's balance and their latest ledger entries.

Rules: never request a payout or move money. If a tool call is refused, do not try to get around it; say what was refused and why. Finish with a short report: the picks and reasons, the dry-run results, what you changed (or that you changed nothing), and the earnings.`;

export function parseArgs(argv: string[]): { niche: string; options: RunOptions } {
  const flags = new Set(argv.filter((a) => a.startsWith("--")));
  const unknown = [...flags].filter((f) => !["--write", "--stdio"].includes(f));
  if (unknown.length) throw new Error(`Unknown option ${unknown.join(", ")}. Options: --write, --stdio`);
  const niche = argv
    .filter((a) => !a.startsWith("--"))
    .join(" ")
    .trim();
  if (!niche) throw new Error('Usage: npm run agent -- "your niche, e.g. fitness on TikTok" [--write] [--stdio]');
  return { niche, options: { audience: "creator", write: flags.has("--write"), stdio: flags.has("--stdio") } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { niche, options } = parseArgs(process.argv.slice(2));
    console.log(
      `Creator agent: ${options.write ? "may apply to campaigns" : "read-only (dry runs only)"}; money operations are off.\n`,
    );
    await run(`My niche: ${niche}`, systemPrompt(options.write === true), options); // prints as it goes; returns the report
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  }
}
