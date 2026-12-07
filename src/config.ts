import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const APP_NAME = "t3ctl";
export const CONFIG_DIR = process.env.T3CTL_CONFIG_DIR ?? join(homedir(), ".config", APP_NAME);
export const CONFIG_PATH = join(CONFIG_DIR, "config.json");
export const T3_HOME = process.env.T3CODE_HOME ?? join(homedir(), ".t3");

export interface Config {
  /** Extra origin to probe (e.g. a remote server). Discovery still prefers the local desktop backend. */
  origin?: string;
  /** Environment id of the server we paired with (from /.well-known/t3/environment). */
  environmentId?: string;
  /** Keychain account key under which the bearer token is stored. */
  keychainAccount?: string;
  /** Scopes granted to our stored session. */
  scopes?: string[];
  /** Connection label used when pairing. */
  label?: string;
  /** ISO expiry of the stored session. */
  expiresAt?: string;
  /** Defaults applied by `threads new` when flags are omitted. */
  defaults?: { runtimeMode?: string; interactionMode?: string; model?: string; effort?: string; env?: string };
  /** `threads new` duplicate / rate-limit guard thresholds (see src/guard.ts for defaults). */
  guard?: { windowSec?: number; similarity?: number; rateMax?: number; rateWindowSec?: number };
  /** User model aliases (alias → slug or server alias). Take priority over the server's own aliases. */
  modelAliases?: Record<string, string>;
}

/**
 * Your own model aliases from config.json. They win over the server's aliases (the catalog's `opus`, `sonnet`, …).
 * t3ctl has no built-in aliases since 0.9.0: the server's always name the current generation.
 */
export function modelAliases(): Record<string, string> {
  return readConfig().modelAliases ?? {};
}

export function readConfig(): Config {
  try {
    return JSON.parse(readFileSync(CONFIG_PATH, "utf8")) as Config;
  } catch {
    return {};
  }
}

export function writeConfig(next: Config): void {
  mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  writeFileSync(CONFIG_PATH, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
}
