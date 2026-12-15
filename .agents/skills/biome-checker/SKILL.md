---
name: biome-checker
description: >-
  Use when the user names specific JavaScript or TypeScript file paths and asks to lint, check,
  type-check, or verify declaration order of those files with Biome and bun check. Do NOT use for
  whole-project or repo-wide fixes, installing or configuring Biome, explaining lint rules,
  formatting other languages, or writing tests. Also use it to apply a returned Biome repair packet
  to selected files and rerun the same check.
argument-hint: <path> [path...]
---

# Biome Checker

## 1. Role & Scope

This skill owns focused static checking for explicitly selected JavaScript and TypeScript paths. It
reports Biome, bun check, and top-level declaration-order results without implementing behavior,
generating tests, or broadening the selected paths. A JavaScript path receives Biome and an explicit
TypeScript `not-applicable` result; a TypeScript path receives Biome and `bun check` type checking.

## 2. Usage

```text
/biome-checker <path> [path...] # check selected JS/TS paths and declaration order
```

The unannotated grammar is:

```text
/biome-checker <path> [path...]
```

Required: one or more selected JavaScript or TypeScript paths. Use the command catalog in this skill
for focused checks and declaration-order actions.

## 3. Immutable Operational Rules

- Resolve every selected path to its nearest `package.json` and use the shared
  `<agents-root>/biome.jsonc`; do not change target configuration or dependencies to obtain a green
  result.
- `// biome-ignore lint/security/noSecrets -` is the only suppression permitted in the tree; a
  suppression of any other rule is itself a finding. Report it, remove the line, and repair the
  finding it hid by restructuring the code - split the function or the file, extract a helper,
  rename the symbol - never by re-suppressing it or by editing the shared config.
- Inspect only direct program children with Tree-sitter's concrete syntax tree. Grammar by
  extension: `.jsx` and `.tsx` use TSX grammar; `.js`, `.mjs`, `.cjs`, `.ts`, `.mts`, and `.cts` use
  TypeScript grammar. The type check follows the language, not the grammar: `.ts`, `.tsx`, `.mts`,
  and `.cts` paths run `bun check`; `.js`, `.jsx`, `.mjs`, and `.cjs` paths report the type check as
  `not-applicable`. Example: `app.jsx` uses TSX grammar, and its type check is `not-applicable`
  because it is JavaScript. A `.jsx` file never uses TypeScript grammar. The grammar follows the
  extension; the type check follows the language.
- Treat imports, unrecognized or side-effecting top-level statements, duplicate providers, shadowed
  names, syntax errors, and dependency cycles as barriers. Do not cross or repair them.
- If declaration order is noncanonical, apply only a returned whole-declaration action packet. Never
  change declaration bodies, signatures, comments, imports, exports, names, or configuration.
- A failed or blocked checker is evidence to return to the owning implementation/test skill. Never
  infer green from a partial command or a passing unrelated path.

## 4. Input & Context Schema

- **Required:** One or more selected `.js`, `.jsx`, `.mjs`, `.cjs`, `.ts`, `.tsx`, `.mts`, or `.cts`
  paths.
- **Optional:** A grouped path list when all paths share the intended check boundary and summary
  mode for a concise multi-file receipt.
- **Context:** Nearest package roots, shared Biome config, compiler installed in `<agents-root>`,
  grammar rules, and the selected path's current source.
- **Unknowns:** Unsupported extensions, missing paths, unresolved package roots, syntax errors,
  barriers, cycles, or a failed action packet are explicit stops. Report the exact path and
  diagnostic.

## 5. Ordered Execution Chain

```text
selected paths -> package/config resolution -> Biome and bun check
               -> declaration-order check -> permitted reorder -> receipt
```

1. **Intake:** Validate each path and extension, resolve its nearest package, and confirm the shared
   config/compiler boundary.
2. **Static checks:** Run Biome for every selected path. Run the type check with `bun check` for
   `.ts`, `.tsx`, `.mts`, and `.cts`; report bun-check as `not-applicable` for JavaScript.
3. **Declaration order:** Run the CST inspection for every selected path. For `passed`, make no
   order edit. For `failed`, require a non-null action packet, read every `requiredActionGroups`
   entry, and immediately apply the packet through
   `declaration-order.ts --apply <one-allowed-path>`; move only whole declarations in the packet's
   `allowedPaths`. The packet is an executable repair instruction, not report-only output. For
   `blocked`, report the duplicate, shadowing, or cycle and make no edit.
4. **Candidate verification:** After one permitted `--apply` reorder batch, rerun the same complete
   inspection command without `--apply`. A path passes only when status is `passed` and
   `actionPacket` is `null`.
5. **Handoff:** Return per-path receipts and any exact diagnostics to the owning skill. Do not
   autofix unrelated files.

### Commands owned by this skill

```bash
bun <agents-root>/scripts/biome-checker.ts <path>
bun <agents-root>/scripts/declaration-order.ts <path>
bun <agents-root>/scripts/declaration-order.ts --apply <path>
bun <agents-root>/scripts/declaration-order.ts --summary <path>
```

Without `--apply`, declaration-order inspection never edits a source file and returns one JSON
envelope whose `data.checks` contain `path`, `status`, `detail`, and `actionPacket`. `--apply` is
allowed only after reviewing a failed packet and applies its CST-proven whole-declaration moves.
Repeat the complete command for another selected path; do not invent shorthand arguments or
section-marker comments.

The explicit `--apply` route is mandatory after a safe failed packet has been reviewed; the packet
must be executed and the identical checker rerun. It is not report-only output.

The receipt shape is the authority: `const` declarations are represented in `checks`; a
`status: "passed"` result has no action, a `status: "failed"` result must include a packet with
`title` and `forbiddenActions`, and a `status: "blocked"` result has no permitted reorder. The rerun
must return `"passed"` before the candidate is accepted.

```bash
bun <agents-root>/scripts/biome-checker.ts <path>
```

```bash
bun <agents-root>/scripts/declaration-order.ts <path>
```

```bash
bun <agents-root>/scripts/declaration-order.ts --apply <path>
```

```bash
bun <agents-root>/scripts/declaration-order.ts --summary <path>
```

### Declaration-order contract

Interfaces and type aliases form one contiguous alphabetical block immediately after imports.
Runtime declarations are dependency-first and alphabetical among independent declarations. A
declaration that uses another comes after it; alphabetical order never overrides that. Example:
`alpha` uses `zeta` and there is no cycle, so `zeta` comes first, then `alpha`; no barrier. The
checker does not use comment regions as ordering metadata. The global `<agents-root>`
`bun run test:lint` gate runs Biome, declaration-order inspection for every TypeScript source, and
the all-skill validator as distinct checkers; a failure in any checker fails the gate and must be
reported separately. It always reports both gate results and fails when either fails. A healthy run
emits one checked-file summary; failure output retains only failed or blocked paths and their action
packets.

If a packet is absent or a structural result is ambiguous, Do not invent a reorder. Do not add
comment-defined regions or use comments as ordering metadata. Do not invent a reorder when the
action packet is absent.

## 6. Output & Completion Contract

Success returns per-path Biome, bun-check or `not-applicable`, and declaration-order results, with
all applicable commands passing under shared rules. The JSON receipt and exit status are the proof.
The global final gate, when selected, remains the final decision.

Failure names the checker, selected path, diagnostic, barrier/cycle, or missing action packet. Do
not claim success from a focused partial result, and do not modify target configuration or unrelated
paths as recovery.

For a failed declaration-order result with a safe packet, failure handling is not complete until the
packet is applied and the identical checker is rerun.

## 7. Evaluation Anchors

- **Canonical:** A selected JavaScript path reports Biome plus bun-check `not-applicable`; a
  selected TypeScript path reports `bun check` type checking.
- **Boundary:** A barrier, cycle, duplicate, shadowed name, syntax error, or action packet with no
  permitted reorder is reported without crossing it.
- **Challenge:** A noncanonical source is fixed only by the returned action packet's
  whole-declaration reorder, then the identical command proves status `passed` with a null packet.
- **Independent verifier:** Command receipts, CST analysis, and the shared lint/type gate
  independently verify the result.
