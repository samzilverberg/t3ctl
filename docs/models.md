# Models

`-m` accepts, in this order:

1. your config aliases: `"modelAliases": { "cheap": "haiku", "opus": "opus-4.8" }` in config.json (alias → slug or
   server alias). They win over the server's names, so this is how to pin an older generation.
2. an exact slug or a **server alias**. The catalog names its own: `opus`, `sonnet`, `fable`, `haiku` always point at
   whatever the app currently calls that name (as of T3 Code 0.1.14: `claude-opus-5-5`, `claude-sonnet-5-5`,
   `claude-fable-5-2`, `claude-haiku-5-5`), plus versioned ones like `opus-4.8`, `sonnet-5.5`.
3. a fuzzy form where spaces/dots become dashes and `claude-` is implied (`"Fable 5.0"` → `claude-fable-5`,
   `"opus 4.7"` → `claude-opus-4-7`).

Prefix with `instanceId/` to pin a provider (`codex/<model>`). t3ctl ≤ 0.8 had its own built-in `opus` → Opus 4.8,
`sonnet` → Sonnet 4.6, `fable` → Fable 5.1; 0.9 dropped them, so `-m opus` and the app's `opus` agree.

`t3ctl models` lists legacy models too (`--no-legacy` hides them, `-a` adds disabled providers). The `aliases`
column shows the server's aliases, your config aliases with a `+` suffix, and `(name)` for a server alias your
config redirects to another model. JSON rows carry `serverAliases`, `configAliases`, `shadowedAliases`.

## Effort and other options

Each model publishes option descriptors (`t3ctl models`; JSON `options` maps every id to its values or
`"boolean"`). `-e/--effort` sets the model's effort-like option: `effort` on Claude, `reasoningEffort` on Codex
(the `effort` column shows which). `--context-window` sets `contextWindow`, `--fast` sets `fastMode`.

Any other option goes through `-O/--option id=value` (repeatable), by its raw id: `-O serviceTier=priority`,
`-O ultracode=true`, `-O reasoningEffort=high`. The id must exist on the chosen model and the value must be one of
its allowed values; boolean options take `true|false|1|0|yes|no|on|off`. Setting the same option twice (`-e low -O
effort=high`, `--fast -O fastMode=false`, or the same `-O` id twice) is refused with `invalid_option`.

Where options start from: `threads new` keeps the project default's options when you stay on its model and only
change some; `threads send` and `schedule update` keep the thread's / task's current options on the same model, and
carry only the effort over (moved between `effort` and `reasoningEffort`, dropped if invalid) when `-m` switches
models.

## Config defaults

`~/.config/t3ctl/config.json` may carry a `defaults` block used by `threads new` when flags are omitted:

```json
{ "defaults": { "runtimeMode": "auto", "interactionMode": "default", "model": "opus", "effort": "high", "env": "worktree" } }
```

`defaults.effort` is skipped when you pass an effort through `-O effort=…` / `-O reasoningEffort=…`.

Built-in runtime mode default is `auto` (T3 Code's own default is `full-access`). Model resolution order for
`threads new`: `-m` → `defaults.model` → project default → server default.
