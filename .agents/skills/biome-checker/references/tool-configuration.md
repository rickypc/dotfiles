# Tool configuration inheritance

Tool configuration follows the same direction. The project policy `extends` the shared
`<agents-root>/biome.jsonc` configuration and may only strengthen rules or narrow file scope. Bun
has no native `bunfig.toml` inheritance: use the shared `<agents-root>/bunfig.toml` directly,
preferably through a symlink, or pass it explicitly with Bun's `--config`. Duplicating it requires
proof that it is an exact synchronized strengthening.

Do not create `aidx.json` merely to repeat the default `bun run test` gate. Add it only for a
different, explicitly justified project gate. It is compact JSON data with an optional string
`finalGate`; AIDX reads it and never executes it as a program.
