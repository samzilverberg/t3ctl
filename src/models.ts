import type { Server } from "./discover.js";
import { modelAliases } from "./config.js";
import { RpcSocket } from "./ws.js";
import { CliError } from "./errors.js";

export interface ModelOptionDescriptor { id: string; label: string; type: string; options?: Array<{ id: string; label: string; isDefault?: boolean }> }
export interface ProviderModel { slug: string; name: string; aliases?: string[]; isLegacy?: boolean; isCustom?: boolean; capabilities?: { optionDescriptors?: ModelOptionDescriptor[] } }
export interface ProviderInstance { instanceId: string; driver: string; displayName: string; enabled: boolean; installed?: boolean; status?: string; models: ProviderModel[]; [k: string]: unknown }

export interface ModelSelection { instanceId: string; model: string; options?: Array<{ id: string; value: string | boolean }> }

export interface ServerConfig { providers: ProviderInstance[]; settings: Record<string, unknown> }

/** `server.getConfig`: provider catalog + server settings in one RPC. */
export async function fetchConfig(server: Server, token: string): Promise<ServerConfig> {
  const sock = new RpcSocket(server, token);
  try {
    const cfg = await sock.request<{ providers: ProviderInstance[]; settings?: Record<string, unknown> }>("server.getConfig", {});
    return { providers: cfg.providers, settings: cfg.settings ?? {} };
  } finally { sock.close(); }
}

export async function fetchProviders(server: Server, token: string): Promise<ProviderInstance[]> {
  return (await fetchConfig(server, token)).providers;
}

export interface ResolvedModel { instance: ProviderInstance; model: ProviderModel }

/** "Fable 5.0" → "fable-5-0"; "claude-opus-4.8" → "claude-opus-4-8". */
export function normalizeModelRef(ref: string): string {
  return ref.trim().toLowerCase().replace(/[\s._]+/g, "-").replace(/-+/g, "-");
}


/**
 * Resolve a model reference across enabled providers. Order:
 * 1. your config `modelAliases` (alias → slug or server alias, e.g. "cheap": "haiku")
 * 2. exact slug or server alias (the catalog's own `opus`, `sonnet`, `fable`, `haiku`, … always mean what the app means)
 * 3. normalized forms: "fable 5.0" → fable-5-0 → claude-fable-5-0 → claude-fable-5 (trailing -0 dropped)
 * Optional "<instanceId>/<model>" prefix pins the provider instance.
 */
export function resolveModel(providers: ProviderInstance[], ref: string, aliases: Record<string, string> = modelAliases()): ResolvedModel {
  const [instPart, modelPart] = ref.includes("/") ? ref.split("/", 2) : [undefined, ref];
  const candidates = providers.filter((p) => p.enabled && (!instPart || p.instanceId === instPart));
  const norm = normalizeModelRef(modelPart);
  const wanted = new Set<string>();
  const aliased = aliases[norm] ?? aliases[modelPart.toLowerCase()];
  if (aliased) wanted.add(normalizeModelRef(aliased));
  wanted.add(norm);
  if (!norm.startsWith("claude-")) wanted.add(`claude-${norm}`);
  for (const w of [...wanted]) { if (w.endsWith("-0")) wanted.add(w.slice(0, -2)); }
  const find = (pred: (m: ProviderModel) => boolean) => { for (const p of candidates) { const m = p.models.find(pred); if (m) return { instance: p, model: m }; } return undefined; };
  for (const w of wanted) {
    const hit = find((m) => normalizeModelRef(m.slug) === w || (m.aliases ?? []).some((a) => normalizeModelRef(a) === w));
    if (hit) return hit;
  }
  const all = candidates.flatMap((p) => p.models.map((m) => `${p.instanceId}/${m.slug}`));
  const userAliases = Object.entries(aliases).map(([k, v]) => `${k}→${v}`);
  throw new CliError("model_unknown", `unknown model "${ref}".${userAliases.length ? ` Config aliases: ${userAliases.join(", ")}.` : ""} Known: ${all.join(", ")} (server aliases: \`t3ctl models\`)`, { ref, aliases, known: all });
}

export type OptionValue = string | boolean;
export interface OptionAssignment { id: string; value: OptionValue }
export interface ModelOptionFlags { effort?: string; contextWindow?: string; fast?: boolean; /** `--option id=value`, raw descriptor ids. */ options?: OptionAssignment[] }

/** Descriptor ids `-e/--effort` maps to, first match wins: Claude's `effort`, Codex's `reasoningEffort`. */
export const EFFORT_OPTION_IDS: readonly string[] = ["effort", "reasoningEffort"];

export function effortDescriptor(model: ProviderModel): ModelOptionDescriptor | undefined {
  const ds = model.capabilities?.optionDescriptors ?? [];
  for (const id of EFFORT_OPTION_IDS) { const d = ds.find((x) => x.id === id); if (d) return d; }
  return undefined;
}

/** The effort of a selection, whichever effort-like id it uses. */
export function effortOf(ms?: { options?: Array<{ id: string; value: unknown }> }): string | undefined {
  for (const id of EFFORT_OPTION_IDS) { const v = ms?.options?.find((o) => o.id === id)?.value; if (typeof v === "string") return v; }
  return undefined;
}

/** Parse repeated `--option id=value` flags. Values stay strings; booleans are coerced per descriptor later. */
export function parseOptionArgs(raw: string[] | undefined): OptionAssignment[] {
  return (raw ?? []).map((r) => {
    const i = r.indexOf("=");
    const id = i > 0 ? r.slice(0, i).trim() : "";
    if (!id) throw new CliError("invalid_option", `--option expects id=value, got "${r}"`, { option: "option", value: r });
    return { id, value: r.slice(i + 1).trim() };
  });
}

/** `--batch` item `options`: an object of id → string|boolean. */
export function optionsFromObject(o: Record<string, unknown>): OptionAssignment[] {
  return Object.entries(o).map(([id, value]) => {
    if (typeof value !== "string" && typeof value !== "boolean") throw new Error(`options.${id} must be a string or boolean`);
    return { id, value };
  });
}

const TRUE_WORDS = ["true", "1", "yes", "on"];
const FALSE_WORDS = ["false", "0", "no", "off"];

/** Validate one value against its descriptor; boolean descriptors take true|false|1|0|yes|no|on|off. */
function coerceOption(slug: string, d: ModelOptionDescriptor, value: OptionValue): OptionValue {
  if (d.type === "boolean") {
    if (typeof value === "boolean") return value;
    const v = value.toLowerCase();
    if (TRUE_WORDS.includes(v)) return true;
    if (FALSE_WORDS.includes(v)) return false;
    throw new CliError("invalid_option", `invalid ${d.id} "${value}" for ${slug}: boolean, use true|false`, { option: d.id, model: slug, allowed: [true, false] });
  }
  const allowed = d.options?.map((o) => o.id);
  if (typeof value === "boolean" || (allowed && !allowed.includes(value))) {
    throw new CliError("invalid_option", `invalid ${d.id} "${value}" for ${slug}.${allowed ? ` Allowed: ${allowed.join(", ")}` : ""}`, { option: d.id, model: slug, ...(allowed ? { allowed } : {}) });
  }
  return value;
}

/**
 * Build a ModelSelection. Flags (`-e`, `--context-window`, `--fast`, `--option`) are validated strictly against the
 * model's option descriptors, and two flags that set the same option are refused. `base` (the options of an earlier
 * selection: the project default, the thread's current model, the task's model) fills in what the flags leave unset;
 * a base value the model does not accept is dropped silently, and an effort-like base value moves to the model's own
 * effort id (Claude `effort` ↔ Codex `reasoningEffort`).
 */
export function buildModelSelection(r: ResolvedModel, opts: ModelOptionFlags, base: ReadonlyArray<{ id: string; value: unknown }> = []): ModelSelection {
  const slug = r.model.slug;
  const descriptors = r.model.capabilities?.optionDescriptors ?? [];
  const effortId = effortDescriptor(r.model)?.id;
  const explicit = new Map<string, { value: OptionValue; flag: string }>();
  const set = (id: string, value: OptionValue, flag: string) => {
    const prev = explicit.get(id);
    if (prev) throw new CliError("invalid_option", `${flag} conflicts with ${prev.flag} (both set ${id})`, { option: id, model: slug, conflict: [prev.flag, flag] });
    explicit.set(id, { value, flag });
  };
  if (opts.effort !== undefined) {
    if (!effortId) throw new CliError("invalid_option", `model ${slug} has no effort option`, { option: "effort", model: slug });
    set(effortId, opts.effort, "-e/--effort");
  }
  if (opts.contextWindow !== undefined) set("contextWindow", opts.contextWindow, "--context-window");
  if (opts.fast !== undefined) set("fastMode", opts.fast, "--fast");
  for (const o of opts.options ?? []) {
    if (opts.effort !== undefined && EFFORT_OPTION_IDS.includes(o.id)) throw new CliError("invalid_option", `--option ${o.id} conflicts with -e/--effort; pass one of them`, { option: o.id, model: slug, conflict: ["-e/--effort", `--option ${o.id}`] });
    set(o.id, o.value, `--option ${o.id}`);
  }
  const out = new Map<string, OptionValue>();
  for (const b of base) {
    const id = EFFORT_OPTION_IDS.includes(b.id) ? effortId : b.id;
    const d = id ? descriptors.find((x) => x.id === id) : undefined;
    if (!d || out.has(d.id) || (typeof b.value !== "string" && typeof b.value !== "boolean")) continue;
    try { out.set(d.id, coerceOption(slug, d, b.value)); } catch { /* not valid for this model: drop */ }
  }
  for (const [id, { value }] of explicit) {
    const d = descriptors.find((x) => x.id === id);
    if (!d) {
      const known = descriptors.map((x) => x.id);
      throw new CliError("invalid_option", `model ${slug} has no ${id} option.${known.length ? ` Options: ${known.join(", ")}` : " It takes no options."}`, { option: id, model: slug, known });
    }
    out.set(id, coerceOption(slug, d, value));
  }
  const options = [...out].map(([id, value]) => ({ id, value }));
  return { instanceId: r.instance.instanceId, model: slug, ...(options.length ? { options } : {}) };
}

/**
 * Model for an existing thread / task: `model` (default: its current one) plus flags. The current options carry over
 * on the same model; switching models carries only the effort.
 */
export function reselectModel(providers: ProviderInstance[], current: ModelSelection | undefined, o: ModelOptionFlags & { model?: string }): ModelSelection {
  const ref = o.model ?? (current?.model ? `${current.instanceId}/${current.model}` : undefined);
  if (!ref) throw new Error("no current model to apply options to; pass --model");
  const resolved = resolveModel(providers, ref);
  const same = current?.instanceId === resolved.instance.instanceId && current?.model === resolved.model.slug;
  const base = (current?.options ?? []).filter((x) => same || EFFORT_OPTION_IDS.includes(x.id));
  return buildModelSelection(resolved, o, base);
}

/** True when any model knob was given (callers skip re-resolving the model otherwise). */
export function hasModelFlags(o: ModelOptionFlags & { model?: string }): boolean {
  return Boolean(o.model || o.effort || o.contextWindow || o.fast !== undefined || o.options?.length);
}
