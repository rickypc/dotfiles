# Command arguments, flags, and gate routes

`<matrix>` and `<skill-file>` are absolute JSONL matrix and skill-file paths. `<pairs>` contains one
or more absolute matrix and skill-file path pairs. `<review-id>` is the persisted review identifier.
`<state>` is `candidate-checked`, `candidate-requested`, or `draft`, as returned by the workflow.
`[description]` is optional scaffold metadata limited to 1,024 characters. `<previous>` and `<next>`
are absolute matrix `.jsonl` or trigger query set `.json` paths; take `<previous>` from
`git show HEAD:<path>` written under the OS temp directory. `<responses>` is an absolute
router-answer `.jsonl` path. A train target is an absolute skill directory (activation track) or an
absolute comprehension set `.json` path (document track). The training CLI is
`bun <agents-root>/scripts/loom/index.ts skill-train measure <skill-path> <responses> [flags]`. The
valid `[flags]` are `--measure-only`, `--attempt <n>`, `--status <ledger-status>`, `--runs <n>`,
`--ledger-root <path>`, and `--skills-root <path>`; statuses are `baseline`, `attempt`, `applied`,
`post-change`, and `rollback`. `<bundle>` is the absolute document bundle `.json` that
`train bundle` printed, saved by the caller; `<answers>` is the absolute `.jsonl` path the reader
writes for `train measure`. `train read` runs
`bun <agents-root>/scripts/loom/index.ts <bundle> <answers>`; its contract is:

```text
exit code is 0 when answered and 1 on any failure, and the failure envelope `data.reason` is `failure`, `integrity`, `missing-dependency`, `no-adapter`, or `too-long`.
```
`no-adapter` returns no answers, blocks the run and writes no receipt.

The pinned Gemma reader is required and answers saved probes.

The loom engine is the single measurement surface over every instruction document class. Read
`bun <agents-root>/scripts/loom/index.ts --help` for the authoritative grammar; its legacy verb set
was `measure <document-path>`,
`edit <document-path> --channel <compress|matrix|deslop> --candidate <absolute-candidate-path>`,
`gate <document-path> [--allow-equal <reason>] [--rebaseline <reason>]`, `verify`, and
`templates hash [--write]`. Every verb takes `--agents-root <absolute-path>` before its arguments,
exactly as the gate routes do. The engine writes one ledger under `evals/instruction-gate/` with
before and after snapshots, and each row carries `readerVersion`, `modelRevision`, and
`runtimeBundleSha256` so two measurements are compared under one instrument. The channel prompt
assets live at `templates/loom/` with a sha256-per-file manifest written only by
`pin templates --write`; every deterministic scan skips that namespace, and `loom pin templates`
runs in `bun run test` as the drift gate. The landed verbs are `measure` and `pin`; `gate`,
`verify`, and the absorbed reader runtime are not landed yet.

For training, in-session child agents may answer blind bundles.

Rule: child-agent answers do not replace the Gemma reader. `<failures>` is an absolute JSON array of
train misses, and `<suggestions>` is the absolute `.jsonl` path written by `train suggest`. For one
document, run `bun scripts/loom/index.ts record <doc-path>` from `<agents-root>`.

`gate verify` runs `bun scripts/loom/index.ts verify`; it is read-only and needs no GPU. `record`
requires a GPU; use the handoff in the ordered execution chain when no approved runner exists. Its
flags are `--allow-equal <reason>`, `--rebaseline <reason>`, and `--allow-swap <reason>`; each needs
a written reason. For a global document with calibrated atoms, `record` protects its core probes
(the ones a calibration run saw flip): losing a core train probe always rejects. Losing any other
train probe is a swap, accepted only with `--allow-swap` and only when the edit gains at least as
many probes as it loses; held-out validation may never lose a pass.

`record` also runs one seeded counterfactual check against git HEAD and rejects an edit that
regresses it. The `gate` routes also take `--agents-root <absolute-path>`, placed before the
document paths. `<doc-path>` is an instruction document path relative to the agents root, or
`descriptions` for skill routing. A skill description decides when the skill is loaded; run
`gate record descriptions` after editing. For a project-local document, pass
`--agents-root <absolute-path>` with the absolute path of the project `.agents` directory. That root
holds the document, its comprehension set, and its receipt. The scripts still run from the global
package. `descriptions` is gated only for the global root. `--runs` belongs to `train measure`,
never `instruction-gate record`. For global catalog freshness, only accepted `record descriptions`
receipts increment manifest `activationRuns`; `train measure --runs` has no effect.

`gate evaluate-batch` runs
`bun <agents-root>/scripts/loom/index.ts evaluate-batch <request> [<output>]`. `<request>` is an
absolute JSON file with `schemaVersion: 1` and a `targets` array. Each target has a `document` path
and 1 to 3 `candidates`; each candidate has an `id` and optional text `source`. If `source` is
absent, that candidate uses the current file. It needs the same GPU route as `gate record`, prints
one JSON result with per-probe pass vectors, measurements, and failure diagnoses, writes the
optional absolute `<output>`, and writes no receipt or ledger. A candidate may also carry `intents`,
each `{"id","op","prompt","options","expected"}` with `op` one of `add`, `modify`, `retire`, or
`move`. The same run scores each intent on the current text and on the candidate text and reports
`before`, `after`, and `proven`: an `add` or `modify` must fail before and pass after, a `retire`
the reverse, and a `move` must pass both times.

`gate calibrate <owner-id>... [--write]` runs `bun <agents-root>/scripts/loom/index.ts calibrate`.
For each document of the owner it mutates up to 8 atoms (delete, negate, and swap two ordered
steps), asks the mutated atom's probes on each mutant, and counts a probe as flipped when its answer
differs from the unmutated answer. It needs the GPU route of `gate record`, prints one JSON report
that lists the probes that never flipped, and with `--write` stores the counts in the atom maps.
`audit` and `atoms` work on atom maps; the train protocol section on atom maps defines atoms, their
findings, and when to run each. Every instruction and skill document has an atom map, and
`audit --check` runs in `bun run test` and fails when one is missing. `propose`, `check`, and
`commit` are the librarian verbs for editing a document; [librarian.md](librarian.md) defines the
delta ops, the verdict, and the refusals, and `seal` records the behavior seals it requires.
`commit` writes the selected candidate but does not refresh its instruction-gate receipt. After
commit, run `gate record`; the old receipt is stale until that command accepts the new text.
