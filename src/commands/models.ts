import type { Command } from "commander";
import { connect, type GlobalOpts } from "../context.js";
import { effortDescriptor, fetchProviders, resolveModel, type ProviderInstance } from "../models.js";
import { emit, renderTable } from "../output.js";
import { modelAliases } from "../config.js";

/**
 * Where each alias points: your config `modelAliases` (resolved like `-m` does) win over the server's own aliases, so a
 * server alias that a config alias redirects elsewhere is marked shadowed. Unresolvable config aliases are skipped.
 */
export function aliasSources(providers: ProviderInstance[], aliases: Record<string, string> = modelAliases()): { config: Map<string, string[]>; shadowed: Set<string> } {
  const config = new Map<string, string[]>();
  for (const name of Object.keys(aliases)) {
    try {
      const r = resolveModel(providers, name, aliases);
      const key = `${r.instance.instanceId}/${r.model.slug}`;
      config.set(key, [...(config.get(key) ?? []), name.toLowerCase()]);
    } catch { /* points at nothing enabled */ }
  }
  const shadowed = new Set([...config.values()].flat());
  return { config, shadowed };
}

export function registerModels(program: Command) {
  program
    .command("models")
    .description("List models available on enabled providers, with their aliases and option values (effort etc.)")
    .option("-a, --all", "include disabled providers too", false)
    .option("--no-legacy", "hide models the server marks legacy")
    .action(async (o: { all: boolean; legacy: boolean }) => {
      const { client, server, format } = await connect(program.opts<GlobalOpts>());
      const providers = await fetchProviders(server, client.token);
      const { config, shadowed } = aliasSources(providers);
      const values = (d?: { options?: Array<{ id: string; isDefault?: boolean }> }) => (d?.options ?? []).map((x) => x.id + (x.isDefault ? "*" : "")).join("|");
      const rows = providers
        .filter((p) => o.all || p.enabled)
        .flatMap((p) => p.models.filter((m) => o.legacy || !m.isLegacy).map((m) => {
          const descriptors = m.capabilities?.optionDescriptors ?? [];
          const effort = effortDescriptor(m);
          const configAliases = config.get(`${p.instanceId}/${m.slug}`) ?? [];
          // A config alias of the same name pointing at this very model is not shadowing anything.
          const serverAliases = (m.aliases ?? []).map((a) => ({ alias: a, shadowed: shadowed.has(a.toLowerCase()) && !configAliases.includes(a.toLowerCase()) }));
          return {
            instanceId: p.instanceId,
            provider: p.displayName,
            status: p.status ?? "",
            model: m.slug,
            aliases: [...configAliases.map((a) => `${a}+`), ...serverAliases.filter((a) => !configAliases.includes(a.alias.toLowerCase())).map((a) => a.shadowed ? `(${a.alias})` : a.alias)].join(","),
            configAliases,
            serverAliases: serverAliases.map((a) => a.alias),
            shadowedAliases: serverAliases.filter((a) => a.shadowed).map((a) => a.alias),
            effortOption: effort?.id ?? null,
            effort: values(effort),
            contextWindow: values(descriptors.find((d) => d.id === "contextWindow")),
            fastMode: descriptors.some((d) => d.id === "fastMode"),
            /** Every descriptor, for `--option id=value`: select → its values, boolean → "boolean". */
            options: Object.fromEntries(descriptors.map((d) => [d.id, d.type === "boolean" ? "boolean" : values(d)])),
            legacy: Boolean(m.isLegacy),
          };
        }));
      const table = rows.map((r) => ({ ...r, effort: r.effort && r.effortOption !== "effort" ? `${r.effortOption}: ${r.effort}` : r.effort, otherOptions: Object.keys(r.options).filter((id) => id !== r.effortOption && id !== "contextWindow").join(",") }));
      emit(format, rows, () => renderTable(table, ["instanceId", "status", "model", "aliases", "effort", "contextWindow", "otherOptions", "legacy"])
        + "\n(* = default value; alias+ = your config modelAliases; (alias) = server alias your config redirects. -e sets the effort column; other options: -O id=value)");
    });
}
