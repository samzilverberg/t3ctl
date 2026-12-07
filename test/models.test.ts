import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModelSelection, effortDescriptor, effortOf, normalizeModelRef, optionsFromObject, parseOptionArgs, reselectModel, resolveModel, type ProviderInstance } from "../src/models.js";
import { aliasSources } from "../src/commands/models.js";
import { mergeItemOptions, parseBatch } from "../src/ops.js";
import { CliError } from "../src/errors.js";

const providers = JSON.parse(readFileSync(new URL("./fixtures/providers.json", import.meta.url), "utf8")) as ProviderInstance[];
const claude = providers.find((p) => p.instanceId === "claudeAgent")!;
const codex = providers.find((p) => p.instanceId === "codex")!;
const slugs = claude.models.map((m) => m.slug);
/** Cheapest non-legacy Codex model in the fixture with reasoningEffort; the test does not care which one. */
const codexModel = codex.models.find((m) => !m.isLegacy && effortDescriptor(m)?.id === "reasoningEffort")!;
const noAliases = {};

const invalid = (code: string, re?: RegExp) => (e: unknown) => {
  assert.ok(e instanceof CliError, String(e));
  assert.equal(e.code, code);
  if (re) assert.match(e.message, re);
  return true;
};

test("fixture sanity: Claude + Codex catalog with server aliases", () => {
  assert.ok(claude.enabled && codex.enabled);
  assert.ok(slugs.includes("claude-opus-4-8"), `fixture lacks claude-opus-4-8: ${slugs.join(", ")}`);
  assert.ok(claude.models.find((m) => m.slug === "claude-opus-5-5")?.aliases?.includes("opus"));
  assert.ok(codexModel, "fixture lacks a Codex model with reasoningEffort");
});

test("normalizeModelRef", () => {
  assert.equal(normalizeModelRef("Fable 5.0"), "fable-5-0");
  assert.equal(normalizeModelRef("claude-opus-4.8"), "claude-opus-4-8");
  assert.equal(normalizeModelRef("  opus__4 8 "), "opus-4-8");
});

test("aliases: the server's own win when the config has none (no stale t3ctl pins)", () => {
  assert.equal(resolveModel(providers, "opus", noAliases).model.slug, "claude-opus-5-5");
  assert.equal(resolveModel(providers, "sonnet", noAliases).model.slug, "claude-sonnet-5-5");
  assert.equal(resolveModel(providers, "fable", noAliases).model.slug, "claude-fable-5-2");
  assert.equal(resolveModel(providers, "haiku", noAliases).model.slug, "claude-haiku-5-5");
  assert.equal(resolveModel(providers, "opus-4.8", noAliases).model.slug, "claude-opus-4-8");
});

test("aliases: config modelAliases beat server aliases, may point at a server alias, add new names", () => {
  const cfg = { opus: "claude-opus-4-8", cheap: "haiku", Fast: "sonnet-5.5" };
  assert.equal(resolveModel(providers, "opus", cfg).model.slug, "claude-opus-4-8");
  assert.equal(resolveModel(providers, "cheap", cfg).model.slug, "claude-haiku-5-5");
  assert.equal(resolveModel(providers, "sonnet", cfg).model.slug, "claude-sonnet-5-5");
  // A config alias whose target does not exist falls through to the server's meaning of the name.
  assert.equal(resolveModel(providers, "fable", { fable: "claude-fable-9" }).model.slug, "claude-fable-5-2");
});

test("aliasSources: config aliases per model, server aliases they redirect are shadowed", () => {
  const { config, shadowed } = aliasSources(providers, { opus: "claude-opus-4-8", cheap: "haiku", ghost: "nope-1" });
  assert.deepEqual(config.get("claudeAgent/claude-opus-4-8"), ["opus"]);
  assert.deepEqual(config.get("claudeAgent/claude-haiku-5-5"), ["cheap"]);
  assert.ok(shadowed.has("opus"));
  assert.equal([...config.values()].flat().includes("ghost"), false);
});

test("exact slug, fuzzy version forms, instance pin", () => {
  assert.equal(resolveModel(providers, "claude-opus-4-8", noAliases).model.slug, "claude-opus-4-8");
  assert.equal(resolveModel(providers, "Opus 4.8", noAliases).model.slug, "claude-opus-4-8");
  assert.equal(resolveModel(providers, "claudeAgent/opus", noAliases).instance.instanceId, "claudeAgent");
  assert.equal(resolveModel(providers, `codex/${codexModel.slug}`, noAliases).instance.instanceId, "codex");
  assert.throws(() => resolveModel(providers, "codex/opus", noAliases), /unknown model/);
  assert.throws(() => resolveModel(providers, "cursor/anything", noAliases), /unknown model/); // disabled instance
  assert.throws(() => resolveModel(providers, "gpt-9", noAliases), /unknown model/);
});

test("buildModelSelection: -e on Claude sets effort, validated", () => {
  const r = resolveModel(providers, "sonnet", noAliases);
  assert.deepEqual(buildModelSelection(r, { effort: "low" }), { instanceId: "claudeAgent", model: "claude-sonnet-5-5", options: [{ id: "effort", value: "low" }] });
  assert.throws(() => buildModelSelection(r, { effort: "ludicrous" }), invalid("invalid_option", /invalid effort "ludicrous"/));
  assert.deepEqual(buildModelSelection(r, {}), { instanceId: "claudeAgent", model: "claude-sonnet-5-5" });
});

test("buildModelSelection: -e on Codex maps to reasoningEffort", () => {
  const r = resolveModel(providers, `codex/${codexModel.slug}`, noAliases);
  assert.deepEqual(buildModelSelection(r, { effort: "high" }).options, [{ id: "reasoningEffort", value: "high" }]);
  assert.throws(() => buildModelSelection(r, { effort: "ultrathink" }), (e) => invalid("invalid_option", /invalid reasoningEffort/)(e) && (e as CliError).details?.option === "reasoningEffort");
  const noEffort = claude.models.find((m) => !effortDescriptor(m))!;
  assert.throws(() => buildModelSelection({ instance: claude, model: noEffort }, { effort: "low" }), invalid("invalid_option", /has no effort option/));
});

test("--option: parse, validate id and value, coerce booleans", () => {
  assert.deepEqual(parseOptionArgs(["serviceTier=priority", " ultracode = yes ", "a=b=c"]), [{ id: "serviceTier", value: "priority" }, { id: "ultracode", value: "yes" }, { id: "a", value: "b=c" }]);
  assert.throws(() => parseOptionArgs(["=x"]), invalid("invalid_option", /id=value/));
  assert.throws(() => parseOptionArgs(["novalue"]), invalid("invalid_option", /id=value/));
  const cx = resolveModel(providers, `codex/${codexModel.slug}`, noAliases);
  assert.deepEqual(buildModelSelection(cx, { options: [{ id: "reasoningEffort", value: "low" }, { id: "serviceTier", value: "priority" }] }).options,
    [{ id: "reasoningEffort", value: "low" }, { id: "serviceTier", value: "priority" }]);
  assert.throws(() => buildModelSelection(cx, { options: [{ id: "serviceTier", value: "turbo" }] }), invalid("invalid_option", /Allowed: default, priority/));
  assert.throws(() => buildModelSelection(cx, { options: [{ id: "effort", value: "low" }] }), invalid("invalid_option", /has no effort option. Options: reasoningEffort/));
  const opus = resolveModel(providers, "opus", noAliases);
  assert.deepEqual(buildModelSelection(opus, { options: [{ id: "ultracode", value: "On" }, { id: "fastMode", value: "0" }] }).options, [{ id: "ultracode", value: true }, { id: "fastMode", value: false }]);
  assert.throws(() => buildModelSelection(opus, { options: [{ id: "ultracode", value: "maybe" }] }), invalid("invalid_option", /boolean/));
});

test("--option: conflicts with -e / --fast / itself are refused", () => {
  const opus = resolveModel(providers, "opus", noAliases);
  assert.throws(() => buildModelSelection(opus, { effort: "low", options: [{ id: "effort", value: "high" }] }), invalid("invalid_option", /conflicts with -e/));
  assert.throws(() => buildModelSelection(opus, { effort: "low", options: [{ id: "reasoningEffort", value: "high" }] }), invalid("invalid_option", /conflicts with -e/));
  assert.throws(() => buildModelSelection(opus, { fast: true, options: [{ id: "fastMode", value: "false" }] }), invalid("invalid_option", /conflicts with --fast/));
  assert.throws(() => buildModelSelection(opus, { options: [{ id: "ultracode", value: "true" }, { id: "ultracode", value: "false" }] }), invalid("invalid_option", /conflicts/));
});

test("base options: kept on the same model, overridden by flags, effort carried across Claude ↔ Codex", () => {
  const opus = resolveModel(providers, "opus", noAliases);
  const base = [{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "bogus", value: "x" }];
  assert.deepEqual(buildModelSelection(opus, { effort: "low" }, base).options, [{ id: "effort", value: "low" }, { id: "fastMode", value: true }]);
  const current = { instanceId: "claudeAgent", model: "claude-opus-5-5", options: [{ id: "effort", value: "high" }, { id: "fastMode", value: true }] };
  assert.deepEqual(reselectModel(providers, current, { options: [{ id: "ultracode", value: "true" }] }).options,
    [{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "ultracode", value: true }]);
  const toCodex = reselectModel(providers, current, { model: `codex/${codexModel.slug}` });
  assert.deepEqual(toCodex.options, [{ id: "reasoningEffort", value: "high" }]);
  // ultrathink has no Codex equivalent: dropped, not an error.
  assert.equal(reselectModel(providers, { ...current, options: [{ id: "effort", value: "ultrathink" }] }, { model: `codex/${codexModel.slug}` }).options, undefined);
  assert.equal(effortOf(toCodex), "high");
  assert.equal(effortOf(current), "high");
});

test("batch items: options object, merged over the shared flags", () => {
  const items = parseBatch(JSON.stringify([{ prompt: "a", options: { reasoningEffort: "low", fastMode: true } }, "b"]));
  assert.deepEqual(items[0].options, [{ id: "reasoningEffort", value: "low" }, { id: "fastMode", value: true }]);
  assert.equal(items[1].options, undefined);
  assert.throws(() => parseBatch(JSON.stringify([{ prompt: "a", options: ["x=1"] }, "b"])), /options must be an object/);
  assert.throws(() => parseBatch(JSON.stringify([{ prompt: "a", options: { x: 1 } }, "b"])), /options.x must be a string or boolean/);
  assert.throws(() => optionsFromObject({ x: null }), /must be a string or boolean/);
  // Item effort (either form) replaces the shared effort (either form); other shared options stay.
  const shared = { effort: "high", options: [{ id: "serviceTier", value: "priority" }] };
  assert.deepEqual(mergeItemOptions(shared, { options: [{ id: "reasoningEffort", value: "low" }] }), { effort: undefined, options: [{ id: "serviceTier", value: "priority" }, { id: "reasoningEffort", value: "low" }] });
  assert.deepEqual(mergeItemOptions({ options: [{ id: "reasoningEffort", value: "low" }] }, { effort: "max" }), { effort: "max" });
  assert.deepEqual(mergeItemOptions(shared, {}), shared);
});
