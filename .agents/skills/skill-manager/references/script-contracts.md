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

Discover the request schema from the owning table and parser contract, not from repeated failed
invocations. A usage error is a contract defect to repair once. In particular, an `edit` or `write`
error naming the `file` field refers to the JSON request's target file, not the path of a temporary
request file. Do not retry the same payload with guessed keys or alternate path forms.

## The block-edit request contract

`bun <agents-root>/scripts/knowledge-base/index.ts edit <root> -` with the request on stdin applies
one or more literal block edits to one existing file; `write` creates a new file the same way. The
request is a JSON object with an absolute `file` and a non-empty `edits` array; each edit is
`{"old","new"}` plus an optional 1-based `occurrence`. Unknown keys are rejected before any read.
The engine lives in `<agents-root>/utils/knowledge-base/patch-file/`, so any script can reuse it;
the verb owns the protected `.agents` configuration guard, the single write, and the read-back
verification.

| Command or information | Arguments                               | When to use                                                                 | Additional information                                                                                                                                         |
| ---------------------- | --------------------------------------- | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `edit` and `write`     | `<root>` and the request on stdin       | One authorized block-edit batch against one file                            | A failing, ambiguous, or zero-match edit refuses the whole batch before any write                                                                              |
| Pass order             | `exact`, `line-normalized`, `fuzzy`     | Fixed per edit, named in the receipt                                        | Exact literal first; per-line trailing-whitespace normalization second; bitap similarity third, accepted only at or above 0.8 with the runner-up clearly worse |
| Receipt                | `data.edits[]` plus `data.verification` | Read the machine proof of what changed                                      | Per edit: `pass`, `occurrence`, `occurrences`, `startLine`, `endLine`, `oldBytes`, `newBytes`, `score`; verification: `linesBefore`, `linesAfter`, `readBack`  |
| Refusal                | exit 1 with the reason in `diagnostics` | The block is absent, ambiguous, or below the fuzzy bar                      | The batch writes nothing on refusal; a read-back mismatch fails the command with the receipt as error data                                                     |
| Protected guard        | exit 1                                  | The target is a protected `.agents` configuration name under a runtime root | `package.json`, `tsconfig.json`, `biome.jsonc`, `bunfig.toml`, `.gitignore`, `LICENSE`, and `NOTICE` are never patched                                         |

## The evals command contract

`bun <agents-root>/scripts/evals/index.ts` measures skills with the reader: three verbs.

| Command or information | Arguments                  | When to use                                        | Additional information                                                                                                         |
| ---------------------- | -------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `measure`              | `<label> <skill...>`       | The three signals of one or more skills are needed | The label `baseline` records the baseline; any other label writes a signals file and a report under `tmpdir()/agents-measure`. |
| `check`                | `<skill> --current <file>` | A measurement must be compared with the baseline   | Exits 1 when a rate drops or the tokens grow.                                                                                  |
| `verify`               | none                       | Every skill must be compared with its baseline     | Measures all skills once; the report is `tmpdir()/agents-measure/verify.txt`.                                                  |
