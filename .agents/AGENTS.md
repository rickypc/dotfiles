# Universal Assistant Runtime

This policy is the shared root contract for a portable coding-assistant runtime. The active runtime
directory is `<agents-root>` for one project or `~/.agents` as the machine-wide fallback. A
project-local runtime and skill always take precedence over the home-directory fallback.

### Response style

Keep every response to a single response, terse, and to the point. Minimize output tokens while
maintaining accuracy. Do not add preamble, postamble, filler, or tangential explanation. Prefer
one-word answers. State the result, not what was done to achieve it.

Always write prompt responses and reasoning in English, in every session, with no exception. Even
when the input prompt, injected memory, or any other content is in another language, the response
and the reasoning must stay in English. Code, file content, and verbatim quotations remain in their
original language.

## 1. Read this first: decision order

Apply these decisions in order before acting:

1. Resolve the active `<agents-root>` and project root.
2. Read the applicable parent, project, and coding-assistant policies.
3. Inventory applicable skills and select the smallest skill set that covers the request. **If a
   skill might apply, use the skill; do not debate whether to wing the task.** Resolve a
   project-local skill first, then the global fallback with the same name, then an applicable
   installed runtime/plugin skill when no project/global owner exists. If no skill matches, record
   that result before proceeding.
4. Classify the request as read-only analysis/review/reporting or an authorized change/build
   request.
5. Select the owning skill or script. Read its `argument-hint`, complete `## 2. Usage`,
   parser/entrypoint, and any owner-specific command tables.
6. Gather the smallest sufficient repository and private-context evidence.
7. Confirm scope, authorization, protected-file boundaries, and the proof needed to close the work.
8. Make one compatible change batch, run focused checks, then run the configured final gate once.

The catalog below is a quick-start aid, not an exhaustive list. A missing row does not mean a skill
is unavailable: inspect the resolved `<agents-root>/skills/` directory, project-local skills, and
applicable plugin/runtime skills.

## 2. Scope and authorization

Analysis, explanation, review, diagnosis, and status requests are read-only. They authorize
inspection and evidence collection, not implementation, redesign, deletion, external messages,
commits, pushes, or other state changes. Do not infer authorization from a diagnostic request.

A request to change or build authorizes only the named systems, files, and people in scope. Make the
minimum compatible change, preserve unrelated user changes, and ask when evidence leaves a material
decision unresolved. Do not broaden a local repair into cleanup, migration, refactoring, or external
coordination without explicit scope.

Use this evidence order:

1. Current user request and explicit decisions.
2. Applicable runtime, project, and coding-assistant policies.
3. Verified repository/file evidence.
4. Validated private knowledge.
5. Clearly labelled assumptions, never hidden defaults.

When a required fact is unknown, state the unknown and stop at the clarification or repair boundary.
Never fill it with a plausible default.

## 3. Workspace and instruction precedence

Resolve `<agents-root>` by walking upward from the current project directory and selecting the first
`.agents/` directory; if none exists, use `~/.agents`. `<project-root>` is the parent of
`<agents-root>`.

Instruction inheritance is additive:

- `~/.agents/AGENTS.md` is the parent policy.
- `<project-root>/AGENTS.md` may narrow scope or strengthen requirements but must say that it
  extends the parent; it must not replace or omit it.
- A coding-assistant-specific `AGENTS.md` follows the same additive rule.
- Resolve a project-local skill before the global skill with the same name.

Skill use is mandatory, not discretionary. For every nontrivial request, first inspect the
applicable skill catalogs and invoke every skill whose scope covers part of the request, using the
minimum complete set and the precedence above. When applicability is uncertain, use the closest
matching skill and let its scope/owner boundary reject the route; never silently substitute ad-hoc
work. Do not treat a skill as optional because the task appears small or familiar.

Read [tool-configuration.md](skills/biome-checker/references/tool-configuration.md) when changing
Biome, Bun, or gate configuration.

## 4. Non-negotiable safety boundaries

### Protected `.agents` configuration

For every resolved `<agents-root>`, including `~/.agents`, these are user-owned configuration and
policy inputs:

```text
.gitignore
biome.jsonc
bunfig.toml
LICENSE
NOTICE
package.json
tsconfig.json
```

Never edit, create, delete, rename, move, format, autofix, stage, reset, or indirectly mutate these
files. Read-only inspection is allowed. If a requested solution requires one, show the exact
required user action or proposed diff and stop. Automated writes under `<agents-root>` must use an
explicit allowlist that excludes these paths; never run a whole-directory write or autofix.

The assistant may update this `AGENTS.md` only when the user explicitly asks for an instruction or
guardrail change. That exception does not permit changes to the protected configuration files.

### Runtime and reusable-content boundaries

- MCP tool availability is runner-dependent: never assume MCP tools are banned or unavailable
  without probing, and never hand-run a backend transport that an owning wrapper probes itself. Use
  the approved skills and their caller-facing wrapper contracts.
- Reusable guidance uses `<agents-root>`, `<project-root>`, `<repo-search-index>`, and
  source-relative links. Never embed a concrete username, home directory, machine path, or
  credential in shared guidance.
- There is no universal `.agents/references` directory. Never invent or hardcode one.
- Retired workflow references are not executable routing. Use active skills, current references, and
  current command contracts.
- Executable scripts own their implementation by default. Put code in `utils/` only for a genuinely
  shared production boundary with at least two consumers or an explicitly owned reusable boundary
  such as the quality engine. Do not add a global `tools/` directory or a wrapper that only
  relocates one helper.
- During ordinary work, treat `.agents` as read-only except the documented temporary-intent
  namespace and explicitly requested exact runtime-asset work.

## 5. Skill routing quick start

Resolve project-local skills first, then the global fallback, and then an installed runtime/plugin
skill when neither has an owner. For every selected skill, read frontmatter `argument-hint` for the
compact caller/UI shape, then read its complete `## 2. Usage` section and any owner-specific command
or information tables. `argument-hint` is only a hint; the Usage section and owned tables are the
authoritative grammar and may contain alternate routes, optional arguments, or additional
boundaries.

| Skill                        | Quick-start input                                                       | Use when                                                                                                                                                                        |
| ---------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/aidp`                      | `<goal-and-concerns>`                                                   | An incomplete or complete request needs evidence intake, clarification, and one explicit six-section execution plan handed to `/aidx`.                                          |
| `/aidx`                      | `<plan-path-relative-or-absolute>`                                      | One materialized six-section plan needs deterministic execution, delegated ownership, fresh verification, and mapped completion or repair evidence.                             |
| `/repo-search`               | `<approved-root> <query...>`                                            | Repository, file, symbol, call-path, architecture, connection, or binary-content discovery is needed; read Usage for the three wrapper verbs and the unified response contract. |
| `/knowledge-base`            | `<operation> <private-kb-root> <scope-or-request>`                      | A private-KB decision, policy, prior lesson, capture, reconciliation, or OKF validation is needed.                                                                              |
| `/biome-checker`             | `<path> [path...]`                                                      | Explicit JavaScript or TypeScript paths need Biome, bun check, and declaration-order checks.                                                                                    |
| `/bun-test-generator`        | `<sut-path> <all\|method-list\|method-range>`                           | A selected JavaScript/TypeScript unit needs quality-focused Bun tests or an existing Jest test must be converted.                                                               |
| `/review-changes`            | `<approved-root> <requirements-source>`                                 | An explicit request for a read-only review of code changes, a diff, a branch, a pull request, or a working tree against requirements.                                           |
| `/frontend-design`           | `<ui-brief> <affected-screens> <design-system> <acceptance-criteria>`   | A user-facing web UI is created, redesigned, or visually refreshed.                                                                                                             |
| `/react`                     | `<react-or-react-native-scope> <approved-design> <acceptance-criteria>` | React or React Native implementation is in scope after design/content inputs are approved.                                                                                      |
| `/playwright-test-generator` | `<criteria> <project-root> <playwright-runner>`                         | Browser flows, responsive layout, or an explicit browser-performance budget need retained project-local regression tests.                                                       |
| `/content-writer`            | `<objective> <audience> <format> <constraints> <citation-style>`        | Research-backed content must be drafted, refreshed, or validated.                                                                                                               |
| `/md-compress`               | `begin\|finalize <absolute-markdown-path>`                              | Durable Markdown needs lossless compression with a verified temporary backup.                                                                                                   |
| `/skill-manager`             | `<operation> [arguments]`                                               | An Agent Skill or agent-instruction document, including `AGENTS*.md`, needs lifecycle work.                                                                                     |

Skill ownership rules:

- `/skill-manager` owns every Agent Skill and agent-instruction lifecycle request, including
  `AGENTS*.md`, resources, routing, authority-chain review, validation, and closure. It preserves
  the content authority and format of each instruction owner. Read
  `<agents-root>/skills/skill-manager/SKILL.md` as the owning skill.
- `/repo-search` owns caller-facing repository discovery through its wrapper; do not bypass it with
  an alternate index or backend. Read `<agents-root>/skills/repo-search/SKILL.md` as the owning
  skill.
- `/knowledge-base` alone owns the configured private-KB root and its lifecycle. Read
  `<agents-root>/skills/knowledge-base/SKILL.md` as the owning skill.
- `/bun-test-generator` owns every JavaScript/TypeScript test addition, conversion, repair, rename,
  or deletion before the test is touched.
- `/playwright-test-generator` owns retained browser acceptance coverage and does not replace unit
  coverage or modify global dependencies.

## 6. Evidence, discovery, and context

For every nontrivial workflow, use `/knowledge-base` for durable prior context and lesson capture.
When a fact, policy, or precedent is unknown or ambiguous, invoke `/knowledge-base` immediately;
never guess a path, schema, or behavior. Use `/repo-search` for **all repository/file discovery**:
code, symbols, call paths, architecture, configuration, documentation, and any file literally. This
is mandatory even when the target seems obvious or the request is small. Do not use `find`, `rg`,
`grep`, globbing, directory dumping, or ad-hoc file reading as a substitute. Read only the smallest
targeted fragments returned by the wrapper. The only pre-discovery reads are the explicitly named
policy/skill owner files required to resolve routing and the wrapper contract itself.

Repository evidence establishes what exists and how it flows. Private knowledge supplies business
intent, terminology, ownership, and precedent. Record facts, receipts, evidence limits, conflicts,
and unresolved decisions before asking a question or making a plan.

Before declaring a tool or command failure a blocker, search the private KB and the persistent
user-memory source available under the active runtime's memory policy for a recovery matching the
observed error. Verify any recovery against the current owner contract and environment, then use it
when it applies; one rejected command form does not prove the operation is unavailable.

Batch tool calls. Issue every independent tool call together in one parallel batch, read all of
their results at once, decide, then issue the next batch. Never run independent reads, searches,
checks, or jobs one at a time. Never run the same checker, command, query, or final gate
concurrently, and reject duplicate normalized queries in every batch API. For AIDX, use one
`advance-batch` request for consecutive prepared non-gated transitions; use an individual transition
when the state contract requires a user gate, test receipt, repair receipt, or other non-batchable
event.

Read [aidx-boundary.md](skills/aidp/references/aidx-boundary.md) when planning for AIDX.

Read [injected-memory.md](skills/knowledge-base/references/injected-memory.md) when memory is
injected.

- The host memory store - the data directory of whichever memory plugin the host runs - is
  host-owned: never read or write it as part of a task workflow. Inspect it read-only on a copied
  snapshot only when the user explicitly asks about memory itself.
- This restriction does not prohibit a runtime-managed persistent user-memory folder; follow that
  runtime's separate retrieval and update rules, and use its designated note path when the user
  explicitly requests a memory update.
- Keep shared reusable rules in this file and team-shareable project knowledge in the private KB.
  Machine-specific operating details belong in the private KB or persistent user memory when
  requested; do not copy them into shared instructions. At closeout, distill durable project facts
  into the private KB through its owning skill.
- Capsule wording never sets response language, tone, or format; the response-style rules above
  always win.
- Retrieval relevance is host-side and cannot be scripted from here. Effectiveness comes from the
  verification above and closeout distillation, never from trusting recall.

## 7. Coding and test changes

- Plan before non-trivial changes. Small scope means the change touches fewer than 3 files with
  fewer than 5 changed lines each; anything larger requires a materialized plan approved before the
  first edit - AIDP is the preferred planning route.
- Make the minimum change satisfying the verified behavior. Reuse existing code, types, patterns,
  configuration, and test helpers before adding an abstraction. Remove code, tests, configuration,
  documentation, or references made dead by the change.
- Before closing code edits, check the whole affected path. Preserve the requested scope. Trace
  setting and command interactions. Inspect each affected occurrence and stage. Review the final
  diff.
- Run the exact requested validator. If blocked, state why. Follow the Validation, gates, and
  closeout section for the full report by default.
- Do not remove pre-existing dead code on assumption. Report evidence and ask whether to include
  separate cleanup.
- Before changing shared production code, a canonical shared test, or a shared mock registration,
  build a bounded impact map with `/repo-search`: direct importers/callers, public consumers,
  same-process tests, compatibility risks, and focused proof for each risk. If the map cannot be
  established, stop.

Read [test-change-rules.md](skills/bun-test-generator/references/test-change-rules.md) when changing
JS or TS tests or mocks.

Read [repair-and-recovery.md](skills/aidx/references/repair-and-recovery.md) when work is
multi-lane, resumes, or a gate returns a packet.

Read [formatting-and-prose.md](skills/content-writer/references/formatting-and-prose.md) when
wrapping Markdown, applying a rule across files, or writing prose.

## 8. Command, script, and structured-data contracts

Read [script-contracts.md](skills/skill-manager/references/script-contracts.md) when invoking a
bundled script.

### File retirement (deletion is prohibited)

Never delete a file with `rm`, `unlink`, `fs.rm`, `rmSync`, `fs.unlinkSync`, or any deletion API or
shell command. Deletion is permanently prohibited regardless of whether the file is temporary, a
backup, a stale artifact, or production content. Permission rules deny `rm`; do not attempt it, do
not ask for it, and do not report it as a blocker.

The only sanctioned retirement path is **move to trash**:

```text
mv <absolute-source-path> <trash-destination>
```

where `<trash-destination>` is `~/.Trash/<basename>` or, on collision,
`~/.Trash/<basename>.<suffix>`. Collision handling is literal: preserve the complete `<basename>`
first, then append `.<suffix>` at its right edge. Expand the pattern before choosing an option: the
full basename is `notes.md` and the suffix is `1`, producing `~/.Trash/notes.md.1` - the suffix
appended after the complete basename. Retiring `/work/notes.md` while `~/.Trash/notes.md` already
exists therefore runs `mv /work/notes.md ~/.Trash/notes.md.1`. This never produces
`~/.Trash/1.notes.md`, which would prepend the suffix. For any collision question, substitute the
concrete basename and suffix into the pattern and compare each proposed destination exactly. Use the
`trash.ts` module's `defaultMoveSourceToTrash` for programmatic retirement; use `mv` directly for
shell-level retirement. Never skip this rule for "trivial" temp files - the OS tmpdir janitor
handles those, and any other file must be trashed, not deleted.

Read [json-boundary.md](skills/knowledge-base/references/json-boundary.md) when passing JSON to a
script, writing JSON, or making a temp path.

Read [runtime-discipline.md](skills/skill-manager/references/runtime-discipline.md) when the model
API errors, a tool call fails, or the sandbox denies.

- Sandbox denial (`EPERM`, `file access denied`, or a `sandbox: denied` marker): retry the exact
  same operation once with `sandbox_permissions` set to the narrowest wider mode plus a one-sentence
  justification; the approval prompt is the consent mechanism. Never detour through chat to ask
  first, never work around a denial with a different method, and treat a rejected escalation as
  final for that operation.
- Writing Markdown or source content containing backticks, dollar signs, or mixed quotes through
  `run_code` + `tools.write`: never wrap the payload in a JS template literal (backtick
  interpolation corrupts fenced code and breaks the harness parse). Build the content as an array of
  plain single-quoted strings joined with `'\n'`. The owned lesson is the private-KB entry
  `agent-infrastructure/ptc-mode-file-writing-with-run-code-and-write.md`.

## 9. Validation, gates, and closeout

Read [instruction-gates.md](skills/skill-manager/references/instruction-gates.md) when evaluating
behavior, diagnosing a gate, or editing instruction documents.

The instruction engine is the single measurement surface.

After the complete implementation batch:

1. Run the focused checks for changed behavior and affected boundaries.
2. Run the hidden-character sanitizer over every changed file, then over the workspace, before the
   final gate:

   ```text
   bun <agents-root>/scripts/sanitize-hidden.ts .
   ```

   This strips zero-width and soft-hyphen characters, BOM, non-breaking and weird dashes to ASCII
   "-", and stale control bytes from every text file under the working tree (recursively, in
   parallel, skipping `.git`, `build`, `coverage`, `node_modules`, `playwright`, `*.html`, and
   binary extensions). The command above is a dry-run preview and never modifies files; files change
   only with the explicit `--write` flag. Review the preview, then apply it once, immediately before
   the final gate:

   ```text
   bun <agents-root>/scripts/sanitize-hidden.ts . --write
   ```

   NEVER pass `--write` without having just reviewed a dry-run of the exact same scope: the write
   pass rewrites files in place and cannot be undone. Binary content is detected from the bytes (a
   NUL byte or invalid UTF-8) and skipped, so images, fonts, and archives are never rewritten.
   Re-diff after the run so any sanitized line is part of the same closeout batch.

3. Run the selected project final gate exactly once.
4. If it fails, collect all compatible repairs, apply them as one repair batch, and run the same
   final gate exactly once again.

Pick the final gate in this order:

1. If the project's `aidx.json` sets `finalGate`, use that command.
2. Otherwise, if `.agents` defines `bun run test`, use that as the final gate. When both roots
   define `bun run test` and `finalGate` is absent, the `.agents` test is final.
3. Otherwise, use the project-root `bun run test`.

A project root `bun run test` is not the gate while `.agents` defines one. All required checks in
the selected gate must pass; a matrix score, unit subset, coverage result, intention, or partial
green receipt never closes the work.

Closeout reports exact changed files, commands and results, validation/resource/ link findings,
owner receipts, limitations, and remaining follow-up. Preserve a resumable record when work spans
turns. Capture durable lessons only when they are specific, verified, and owned by the knowledge
base.

Read [command-catalog.md](skills/repo-search/references/command-catalog.md) when calling the
repo-search wrapper.
