import { InvalidArgumentError } from "commander";

/** Commander parser for counts and seconds: rejects "abc", "-1", "1.5" as a usage error instead of NaN. */
/** Commander collector for repeatable flags (`-O a=1 -O b=2`). */
export function collectOption(v: string, prev: string[]): string[] {
  return [...prev, v];
}

export const OPTION_HELP = "model option by raw id, repeatable: reasoningEffort=high, serviceTier=priority, ultracode=true (ids and values: `t3ctl models`; validated per model)";

export function intArg(v: string): number {
  if (!/^\d+$/.test(v.trim())) throw new InvalidArgumentError("expected a whole number");
  return Number(v);
}
