# Universal Assistant Runtime

This policy is the shared root contract for a portable coding-assistant runtime. The active runtime
directory is `<agents-root>` for one project or `~/.agents` as the machine-wide fallback. A
project-local runtime and skill always take precedence over the home-directory fallback.

### Hard rules

1. Invoke the owning skill before any nontrivial action; when in doubt, use the skill.
2. Search the private KB with `/knowledge-base` before deciding or asking.
3. Use `/local-rag` for all local file-tree discovery, including a runtime root such as
   `<agents-root>`, a configuration tree, a documentation directory, the plans folder, and one named
   file. "Repository" never narrows this rule.
4. Never use `grep`, `find`, `rg`, shell globs, `ls`, directory dumping, or ad-hoc file reads for
   discovery; enumerating a directory goes through `read` on its exact path.
5. Never edit a Markdown instruction file outside its `/md-compress` begin and finalize transaction.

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

The catalog is a quick-start aid, not an exhaustive list. A missing row does not mean a skill is
unavailable: inspect the resolved `<agents-root>/skills/` directory, project-local skills, and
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
Every LLM must read the full request, identify its outcome, scope, constraints, and completion
proof, then complete authorized work by the shortest valid path and verify it. Resolve uncertainty
from context; ask only about missing facts that materially block correctness or authorization. Never
repeat answered questions or ask for approval already granted. Treat follow-ups as steering; answer
status briefly and resume active work unless the user cancels. DON'T WASTE user tokens: avoid extra
investigation, planning, narration, or checks beyond task needs and required gates. Report only
verified results and exact blockers. Never fill it with a plausible default.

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
minimum complete set and the precedence above.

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
- Reusable guidance uses `<agents-root>`, `<project-root>`, `<plan-index>`, and source-relative
  links. Never embed a concrete username, home directory, machine path, or credential in shared
  guidance.
- There is no universal `.agents/references` directory. Never invent or hardcode one.
- Retired workflow references are not executable routing. Use active skills, current references, and
  current command contracts.
- Executable scripts own their implementation by default. Put code in `utils/` only for a genuinely
  shared production boundary with at least two consumers or an explicitly owned reusable boundary
  such as the quality engine. Do not add a global `tools/` directory or a wrapper that only
  relocates one helper.
- During ordinary work, treat `.agents` as read-only except the documented temporary-intent
  namespace and explicitly requested exact runtime-asset work.

### Suppression and engine boundaries

- `// biome-ignore lint/security/noSecrets -` is the only suppression permitted anywhere in the
  tree. Remove every other suppression and repair the finding it hid by restructuring the code;
  never re-suppress a finding.
- `scripts/evals` is the only integrated engine: the frozen contract matrices, the ledger, the atom
  maps, the record and verify routes and the reader lane all live under it, and no new code lands
  outside it.
- The data room is `corpus/` under `<agents-root>`, and one namespace holds it end to end: a path
  recorded inside a ledger row, a manifest, a receipt or an atom map uses the same `corpus/` prefix
  the folders use, so a recorded path and a physical path are one string and
  `scripts/evals/corpus.ts` resolves it with no translation layer.
- The engine samples the available resources, applies a 25 percent buffer and splits work into waves
  itself, so a caller hands over only the run count.

## 5. Skill routing quick start

Resolve project-local skills first, then the global fallback, and then an installed runtime/plugin
skill when neither has an owner. For every selected skill, read frontmatter `argument-hint` for the
compact caller/UI shape, then read its complete `## 2. Usage` section and any owner-specific command
or information tables. `argument-hint` is only a hint; the Usage section and owned tables are the
authoritative grammar and may contain alternate routes, optional arguments, or additional
boundaries.

Read [skill-routing-catalog.md](skills/skill-manager/references/skill-routing-catalog.md) when
routing a request to a skill or checking a quick-start input; the catalog holds one row per
installed skill and mirrors each package's `argument-hint` and description.

Skill ownership rules:

- `/skill-manager` owns every Agent Skill and agent-instruction lifecycle request, including
  `AGENTS*.md`, resources, routing, authority-chain review, validation, and closure. It preserves
  the content authority and format of each instruction owner. Read
  `<agents-root>/skills/skill-manager/SKILL.md` as the owning skill.
- `/local-rag` owns caller-facing local file discovery through its wrapper; do not bypass it with an
  alternate index or backend. Read `<agents-root>/skills/local-rag/SKILL.md` as the owning skill. An
  approved root is explicit and is never limited to a git repository: `<agents-root>`, a
  configuration tree, a documentation directory, and the plans folder are approved roots.
- `/mandatory-task-log` owns the pre-`/aidp` session-scoped in-flight state and its purge-safe
  ledger; `/aidp` and `/knowledge-base` do not own it. Read
  `<agents-root>/skills/mandatory-task-log/SKILL.md` as the owning skill.
- `/knowledge-base` alone owns the configured private-KB root and its lifecycle. Read
  `<agents-root>/skills/knowledge-base/SKILL.md` as the owning skill.
- `/bun-test-generator` owns every JavaScript/TypeScript test addition, conversion, repair, rename,
  or deletion before the test is touched.
- `/playwright-test-generator` owns retained browser acceptance coverage and does not replace unit
  coverage or modify global dependencies.

## 6. Evidence, discovery, and context

For every nontrivial workflow, use `/knowledge-base` for durable prior context and lesson capture.
When a fact, policy, or precedent is unknown or ambiguous, invoke `/knowledge-base` immediately;
never guess a path, schema, or behavior. Use `/local-rag` for **all local file-tree discovery**:
code, symbols, call paths, architecture, configuration, documentation, directory listings, and any
file literally. Do not use `find`, `rg`, `grep`, globbing, directory dumping, or ad-hoc file reading
as a substitute. Read only the smallest targeted fragments returned by the wrapper. The only
pre-discovery reads are the explicitly named policy/skill owner files required to resolve routing
and the wrapper contract itself.

A closeout that performed discovery is not complete until it states, in one line, that every
discovery step ran through `/local-rag` and enumerates any caller-side `find`, `rg`, `grep`, glob,
`ls`, or directory dump it still contains. A silent bypass is a missed signal, not a shortcut.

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
concurrently, and reject duplicate normalized queries in every batch API. For AIDX, drive plan steps
one at a time through the `scripts/plans/aidx-step.ts` verbs; independent read-only calls inside one
step may be batched.

Read [aidx-boundary.md](skills/aidp/references/aidx-boundary.md) when planning for AIDX.

Read [injected-memory.md](skills/knowledge-base/references/injected-memory.md) when memory is
injected.

- The host memory store - the data directory of whichever memory plugin the host runs - is
  host-owned: never read or write it inside a task workflow. Reading the rules above it is not
  optional; they govern every memory path.

## 7. Coding and test changes

- Plan before non-trivial changes. Small scope means the change touches fewer than 3 files with
  fewer than 5 changed lines each; anything larger requires a materialized plan approved before the
  first edit - AIDP is the preferred planning route.
- Apply every authorized file edit through
  `bun <agents-root>/scripts/patch-file.ts apply <absolute-request-json-under-os-tempdir>`; the
  request is one `{"file","edits":[{"old","new"}]}` document materialized through the JSON boundary.
  Exact literal matching is pass one, per-line whitespace normalization is pass two, and fuzzy
  similarity is pass three behind a fail-closed score; a block that matches more than once without a
  1-based `occurrence` refuses the whole batch, nothing is written unless every edit resolves, and
  the written file is read back and compared byte-for-byte. When the output token limit forces
  section-by-section work, send one request per section; the engine applies edits in order, so later
  sections always see earlier results.
- Run the frozen contract matrices through
  `bun <agents-root>/scripts/evals/index.ts compile <source-document> <cases-jsonl> <output-json>`
  then `run <config-json>` and `report <results-json>`: the CLI compiles the frozen cases into a
  promptfoo configuration, runs the promptfoo CLI as a child process, and maps the results back to
  our case identifiers. The compile step builds the assertion evidence with the engine's own rules -
  the linked-evidence derivation in `utils/skill-manager/index.ts` and `normalizedText` from
  `scripts/evals/engine/matrix.ts` - so a green promptfoo run and a green engine run mean the same
  thing. Behavior cases and the non-text assertion kinds stay with the engine's own lane and are
  reported as excluded, never silently dropped.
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
  build a bounded impact map with `/local-rag`: direct importers/callers, public consumers,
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

Never delete a file with `rm`, `unlink`, or any deletion API or shell command; deletion is
permanently prohibited and `mv` to `~/.Trash` is the only sanctioned retirement path.

Read [runtime-discipline.md](skills/skill-manager/references/runtime-discipline.md) when retiring a
file or resolving a trash collision.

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
behavior, diagnosing a gate, editing instruction documents, or closing a change batch; that
reference owns the sanitizer dry run and the single final-gate run.

The instruction engine is the single measurement surface.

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

When a plan completes, its distilled lessons, the plan itself and the session task log move into the
private knowledge base first, and only then does the plan retire and the task log retire to the
trash root, each with one manifest row. The knowledge-base step never precedes the task-log close.

Read [command-catalog.md](skills/local-rag/references/command-catalog.md) when calling the local-rag
wrapper.
