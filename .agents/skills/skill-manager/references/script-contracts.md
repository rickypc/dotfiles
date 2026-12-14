# Script command contracts

Before invoking any script or skill command, read its owning command catalog and parser/entrypoint.
Bundled `scripts/` own repeated or fragile operations; inspect `--help` only when the owning skill
does not already provide the contract. Verify exact arity, positional meanings, transport type
(path, inline string, or temporary request file), and JSON schema. Validate the request with the
owner parser before any side effect. A rejected invocation is a command-contract defect to repair,
not evidence and not a reason to repeat the same malformed command.

Every bundled script shares the `utils/cli` base: its default JSON output is one envelope with `ok`,
`command`, `data`, `diagnostics`, and `exitCode`, and the documented result is its `data`. Exit 0 is
success, 1 failure, and 2 a usage error.

Every bundled script accepts exactly one `--help` or `-h` argument as a side-effect-free metadata
route. It prints that script's usage contract to stdout, exits successfully, and performs no file,
process, network, or stdin work. Treat this universal option as part of every script's input/output
contract; owner tables need not repeat it in every row.

## The patch-file request contract

`bun <agents-root>/scripts/patch-file.ts apply <absolute-request-json-under-os-tempdir>` applies one
or more literal block edits to one file. The request is a JSON object with an absolute `file` and a
non-empty `edits` array; each edit is `{"old","new"}` plus an optional 1-based `occurrence`. Unknown
keys are rejected before any read. The engine lives in `<agents-root>/utils/patch-file/`, so any
script can reuse it; the CLI owns the temporary-path boundary, the protected `.agents` configuration
guard, the single write, and the read-back verification.

| Command or information | Arguments                                       | When to use                                                                 | Additional information                                                                                                                                         |
| ---------------------- | ----------------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apply`                | `<absolute-request-json-path-under-os-tempdir>` | One authorized block-edit batch against one file                            | `--dry-run` plans and reports without writing; a failing, ambiguous, or zero-match edit refuses the whole batch before any write                               |
| Pass order             | `exact`, `line-normalized`, `fuzzy`             | Fixed per edit, named in the receipt                                        | Exact literal first; per-line trailing-whitespace normalization second; bitap similarity third, accepted only at or above 0.8 with the runner-up clearly worse |
| Receipt                | `data.edits[]` plus `data.verification`         | Read the machine proof of what changed                                      | Per edit: `pass`, `occurrence`, `occurrences`, `startLine`, `endLine`, `oldBytes`, `newBytes`, `score`; verification: `linesBefore`, `linesAfter`, `readBack`  |
| Refusal                | exit 1 with the reason in `diagnostics`         | The block is absent, ambiguous, or below the fuzzy bar                      | The batch writes nothing on refusal; a read-back mismatch fails the command with the receipt as error data                                                     |
| Protected guard        | exit 1                                          | The target is a protected `.agents` configuration name under a runtime root | `package.json`, `tsconfig.json`, `biome.jsonc`, `bunfig.toml`, `.gitignore`, `LICENSE`, and `NOTICE` are never patched                                         |

## The evals command contract

`bun <agents-root>/scripts/evals/index.ts` runs the frozen contract matrices through the promptfoo
CLI. The frozen cases stay the single source of truth in `<agents-root>/evals`; the compile step
generates the promptfoo configuration, the run step spawns promptfoo through the injected executor,
and the report step maps the results back to our case identifiers and assertion names. The evidence
bundle is built by the engine's own rules, so a green promptfoo run and a green engine run agree.

| Command or information | Arguments                                       | When to use                                           | Additional information                                                                                                                                                                    |
| ---------------------- | ----------------------------------------------- | ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `compile`              | `<source-document> <cases-jsonl> <output-json>` | One frozen contract matrix must run through promptfoo | Writes one test per contract case with the engine evidence bundle; behavior cases are excluded and named in the receipt; a non-text assertion kind refuses the compile                    |
| `run`                  | `<config-json-path>`                            | The compiled matrix must execute                      | Spawns `node_modules/.bin/promptfoo eval` with `--no-cache --no-write`; exit 100 means assertions failed and is reported as `outcome: "failed"`, any other nonzero exit fails the command |
| `report`               | `<results-json-path>`                           | One promptfoo result file must become our receipt     | Maps each failing row to `caseId:kind:index`; a row without a case identifier refuses the report; a failing report exits 1 with the receipt as error data                                 |
