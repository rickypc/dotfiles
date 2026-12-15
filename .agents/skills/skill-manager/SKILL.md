---
name: skill-manager
description: >-
  Use whenever the requested work maintains or evaluates an Agent Skill or agent instruction/policy
  file: create, edit, repair, restructure, merge, rename, validate, check links/resources or stale
  guidance, tune activation descriptions/evals, run Skill Manager's training loop, or reconcile
  policy conflicts. Requests to make a skill trigger reliably or run its training loop belong here
  even when the target skill is named; they do not ask you to execute that target skill. Do NOT use
  to install or execute another skill, discover repository facts, review or implement product code,
  compress unrelated Markdown (use md-compress), or plan unrelated software work. Skill evaluation
  design, activation tuning, frontmatter repair, and restructuring remain Skill Manager work even
  when phrased as general planning.
argument-hint: <operation> [arguments]
---

# Skill Manager - Govern Agent Skills and Instructions

## 1. Role & Scope

Skill Manager owns Agent Skills and user-authorized instruction lifecycles: `AGENTS*.md`, runtime
policies, workflow guides, and playbooks. It governs scope, routing, references, validation, and
closeout; policy/domain owners retain requirement authority.

For skills, it owns frontmatter, paths, routing, delegated owners, references/assets, matrices, and
prose/link review. Domain skills may advise or perform delegated work but cannot mutate packages.
For instructions, it resolves the active chain and preserves owner and format without imposing the
skill template.

`scripts/evals` owns CLI/input checks, deterministic measures, receipts, and state: the engine
modules under `scripts/evals/engine`, the gate and reader lanes, the `corpus` data room, and the
entrypoint `scripts/evals/index.ts`. `train measure` scores; `objective-reader` answers saved probes
and checks output format with its pinned model; `instruction-gate record` applies receipt policy;
`verify` checks freshness. Outputs are evidence, not repair decisions. The agent chooses commands,
source-checks findings, edits, and picks next steps; the user owns project decisions/approvals.

Training rule: no provider endpoint, credential, or model identifier exists. The local flow uses the
pinned reader.

Training route: the training loop rides the `scripts/evals/index.ts` entrypoint through its record,
measure, verify and edit verbs; no standalone engine and no second eval surface exists.

Suppression rule: `// biome-ignore lint/security/noSecrets -` is the only suppression permitted in
the tree. Any other suppression is itself a finding: remove it and repair the hidden finding by
restructuring the code, never by re-suppressing it.

Loom templates: `templates/loom/` holds the channel prompt assets the loom engine owns. Skill
Manager reads them as inputs and never manages them: no atom map, no comprehension set, no receipt,
and no training lane applies to that namespace, and every deterministic scan skips it through
`utils/scan-ignore.ts`.

Load only needed references: [train-protocol.md](references/train-protocol.md),
[skill-lifecycle.md](references/skill-lifecycle.md),
[skill-template.md](references/skill-template.md),
[agent-skills-guidance.md](references/agent-skills-guidance.md), and
[index.md](references/index.md).

## 2. Usage

Use this skill for Agent Skill creation, update, review, rename, synchronization, optimization,
training, validation, and repair, and for user-authorized lifecycle work on an agent instruction
document.

```text
/skill-manager instructions <file-path> <operation>                          maintain one instruction document
/skill-manager skill init <skill-path> [description]                         create an Agent Skill scaffold
/skill-manager skill validate <skill-path>                                   validate one Agent Skill package
/skill-manager skill review <root> [additional-root]                         review prose, policy chain, and links
/skill-manager skill evaluate <phase> <matrix> <skill-file>                  evaluate one frozen matrix phase
/skill-manager skill batch <review-id> <phase> <pairs>                       evaluate multiple skill targets
/skill-manager skill packet <review-id> <state> <path>                       create the next repair action packet
/skill-manager skill ratchet <previous> <next>                               prove a matrix or query set only grew
/skill-manager skill train bundle <skill-path>                               emit the blind router bundle
/skill-manager skill train measure <skill-path> <responses> [flags]          score, gate, append ledger
/skill-manager skill train measure <skill-path> --track contract             score the SKILL.md body from its matrix
/skill-manager skill train select <skill-path> [--track contract]            report winner, live state, next action
/skill-manager skill audit <agents-root> [owner-id]                          read-only atom-map audit: findings and probe sensitivity per owner
/skill-manager skill audit <agents-root> --check                             fail unless every instruction document has an atom map that audits clean
/skill-manager skill atoms <agents-root> [owner-id] [--write]                preview or rebuild atom maps, manifest lists, and source hashes after an edit
/skill-manager skill register <agents-root> <reference-path>... [--write]    preview or add the manifest entries of a new skill reference document
/skill-manager skill comprehension <agents-root> <skills/<skill>/<doc>.md>   draft a new comprehension set for one skill document; --write saves it
/skill-manager skill balance <agents-root> [--write]                         preview or rebalance the answer letters of comprehension sets
/skill-manager skill propose <agents-root> <proposal-json>                   snapshot up to 3 candidate deltas for one document; writes no repository file
/skill-manager skill check <agents-root> <batch-id>                          score the batch in one GPU reader run; print one verdict and the selected candidate; a behavioral edit needs a passing seal
/skill-manager skill commit <agents-root> <batch-id>                         write the selected candidate; the only verb that writes an instruction file
/skill-manager skill seal <agents-root> <owner> <case> <capture> <sha>       seal one target run of a behavior case against a candidate text
/skill-manager reader answer <bundle> <answers>                              answer a document bundle with the local objective reader
/skill-manager reader suggest <bundle> <failures> <suggestions>              ask the objective reader how to fix its train misses
/skill-manager record [flags] [<doc-path>...]                                record a never-worse receipt; flags may add --agents-root <absolute-path>
/skill-manager record --dry-run --candidates <request> [<output>]            score candidate texts per document in one reader run; no receipt
/skill-manager verify [--agents-root <absolute-path>]                        require a current receipt for every instruction
/skill-manager calibrate <owner-id>... [--write]                             mutate atoms and record which probes flip; --write stores it in the maps
# Usage governance: keep required <name> and optional [name] arguments explicit.
```

The routes above are the whole invocation catalog, and every one of them is an agent workflow this
skill performs. Each mechanical operation underneath a route is one engine verb, and the engine CLI
is the only surface that runs them: read [command-details.md](references/command-details.md) for the
argument, flag, and gate detail of a verb, and run `bun scripts/evals/index.ts --help` for the live
verb list. A bun line therefore never appears in this catalog, and a reader always knows whether a
line names an agent route or the engine surface.

For the `instructions` route, `<operation>` is `create`, `update`, `review`, `rename`,
`synchronize`, `optimize`, `validate`, or `repair`. `<file-path>` is the exact absolute instruction
path; `<skill-path>` is the absolute package directory. `[additional-root]` is an optional
additional static root used when a runtime adapter or neighboring static consumer must be reviewed.
The engine’s `skill-*` routes are agent workflows, not terminal commands. Use the engine's CLI verb
for each mechanical operation, with only that verb's documented flags. The `<phase>` value depends
on the route:

`batch` accepts `baseline` or `candidate` only; `batch` never accepts `challenge`. Phase sets belong
to their route: `evaluate` accepts `baseline`, `candidate`, and `challenge`, and that list is not
`batch`'s. Never carry `evaluate`'s `challenge` phase into `batch`.

Read [command-details.md](references/command-details.md) when you need an argument, flag, or gate
route detail for a command.

Usage governance: the aligned block is the only invocation catalog. Use `<name>` for required
arguments, `[name]` for optional arguments, and `-` when a command takes none. Keep comments
column-aligned; put normal actions first, alternatives at their decision point, and recovery last.
Describe the observable result or next action in each comment. Define every referenced command in
the block and put its dependencies in `Ordered Execution Chain`.

### Domain-owned command and information tables

Put domain-owned command and information tables outside the invocation catalog under their owning
section, with exactly four columns:

`Command or information` | `Arguments` | `When to use` | `Additional information`

Keep one downstream route per row. Preserve owner commands and argument placeholders, state the
observable condition for use, and put receipts, fallbacks, restrictions, and implementation details
in the final column. Review all sections and linked prose for this distinction: reject duplicate
invocation catalogs, but retain necessary owner-specific tables outside `Usage`.

## 3. Immutable Operational Rules

- Preserve one owner for each policy decision, command, information path, router, and completion
  gate. Skill Manager governs the file lifecycle; it does not replace the file's policy owner.
- Resolve the active instruction chain from runtime and repository evidence before editing. An
  `AGENTS*.md` filename alone does not prove that the file is active. Follow explicit lane and path
  exclusions; never use an inactive file as a workaround.
- A child policy extends its applicable parent and preserves precedence, ownership, and unrelated
  user changes. Never replace the parent, invent missing authority, or edit beyond authorized scope.
- Keep the target document's existing format and governing requirements. Apply the seven-section
  contract only to Agent Skill `SKILL.md` files; do not force instruction files into the skill
  template.
- Every instruction document edit happens only inside this skill's lifecycle: one `/md-compress`
  begin and finalize transaction, then the instruction-gate record. No instruction file is edited
  outside that supervision, and a lint repair never rewrites one.
- Instruction documents carry current state only. Replace the stale statement with the current one;
  never record what a rule, path, or owner was before, and never carry a migration narrative into an
  instruction. The task log and the knowledge base hold history, never an instruction document.

Read [authoring-rules.md](references/authoring-rules.md) when editing a skill or an instruction
document.

Read [training-rules.md](references/training-rules.md) when training, measuring, or recording a
document.

## 4. Input & Context Schema

- **Required:** The requested lifecycle operation, exact absolute target path or static root,
  artifact type, applicable policy owner, and proof needed to close the change. Skill changes also
  require the applicable matrix and evaluation assets.
- **Optional:** Additional static roots, a review id, a skill selector, candidate or challenge
  phase, delegated receipt, or forward-test request.
- **Context:** Active parent and child instructions, runtime file precedence, linked durable prose,
  package resources, consumers, ignore rules, user changes, matrix and rubric, and configured gates.
- **Unknowns:** Missing authority, active-path resolution, source, matrix, verifier, access, or
  completion proof; invalid scope; stale link; missing resource; or unresolved adapter is a stop.
  Ask only for the missing fact that changes scope or correctness. Do not invent a score, provider,
  credential, source, or evidence.
- **Skill migration:** Record a content-ownership map before rewriting. Every retained block belongs
  to one of the seven sections or a linked reference; obsolete blocks are removed. A block that fits
  no section goes to a linked reference, never a new section.
- **Instruction maintenance:** Record which files are active, their parent/child relationships, and
  why each is in scope. Do not infer applicability from a filename or edit an excluded lane.

For a global `.agents` review, read `.agents/.gitignore` first. Exclude every ignored path and
machine-local runtime or coverage state; include every applicable declared non-ignored static path,
including project, coding-assistant, and runtime-selected override roots. Verify that each existing
child policy extends its available parent. Keep reusable guidance placeholder-based; put concrete
paths only in the corresponding local policy.

## 5. Ordered Execution Chain

```text
request -> artifact and active owner -> review state and frozen matrix
        -> Markdown guards -> RED -> cohesive candidate -> GREEN/REFACTOR/challenge
        -> deterministic validation -> owner review and gate -> closeout
```

1. **Resolve:** Identify the exact artifact and operation. For no-edit Markdown passes in the review
   set, run `/md-compress guard <absolute-markdown-path>` before reading and require its `guarded`
   receipt. The guard returns `guarded`; read-only review still requires it. For instructions,
   establish the active file, its owner, parent chain, exclusions, and consumers. For a skill,
   resolve its package and linked local prose assets, plus static roots, consumers, ignore scope,
   and adapter. Follow each asset recursively, inventory top-level and nested content, map each
   block to an owner, and record the review set before baseline.
2. **Prepare evidence:** Preserve existing user changes. Resume or prepare the matching review,
   define a non-filler matrix, freeze its fingerprint, record source fingerprints, and run RED
   before editing. Retain exact failures and rationalizations. For instructions, capture the
   authority chain and relevant requirements.
3. **Guard and edit:** Follow the transaction defined by `/md-compress begin` and
   `/md-compress finalize` in Immutable Operational Rules. Keep instruction documents in their
   existing format. For a skill, map ownership and rewrite the full source in place as one cohesive
   seven-section document. Keep invocation grammar in `Usage`, routing rules with their owner, and
   branch or downstream command-information tables in their owning section. Use nested subsections
   where needed; remove superseded blocks.
4. **Check:** Run GREEN against the same matrix and require a changed source fingerprint. Use
   REFACTOR to close new loopholes, then run challenge cases against the same candidate source and
   matrix. For description or body changes that affect activation, run the in-session training loop
   below against `<agents-root>/corpus/skills/<skill>/trigger-queries.json`. For output changes,
   compare clean with-skill and without-skill or prior-version runs, grade each assertion with
   evidence, retain timing/token deltas, and manually review outputs. For instructions, review
   precedence, active-path selection, links, cross-file conflicts, and the exact requested rule.
5. **Preflight, record, and react:** Use only owner-script flags; flags never transfer between
   scripts. Finish all authorized source and evaluation-set edits before GPU `record`; each edit
   gets one batched reader check.
   - The script owns input checks, answer parsing, measurements, held-out scoring, and receipt
     policy. The agent owns command selection, source verification, failure classification, repair,
     and retry.
   - Run `bun scripts/validate/skills.ts` from `<agents-root>`; require `status: valid` for package
     checks, matrix cases, query-set IDs/counts, and local prose links.
   - Preview `bun scripts/evals/index.ts skill atoms <agents-root> <owner-id>`; resolve every
     `unresolvedProbes`, rerun with `--write`, record retirement reasons, refresh the fingerprint,
     and require `bun scripts/evals/index.ts skill audit <agents-root> --check`.
   - Measure the edited document through the loom engine:
     `bun <agents-root>/scripts/evals/index.ts measure <document-path>` reports lane findings,
     writes nothing (`--check` exits 1 on a finding); `record <document-path>` writes the
     never-worse receipt; `record --guard-only` reseals the prior measurement over a rewrite that
     lost no atom. The compress, matrix, and deslop channels run guards first and generate
     candidates in two steps: `edit <document-path> --channel <compress|matrix|deslop>` prepares a
     child prompt, and `edit ... --candidates <answer-path> [--pick <label>]` judges the answer,
     appending one ledger row.
   - Follow [train-protocol.md](references/train-protocol.md) for retry guidance after a rejection.
   - `train measure --track contract --attempt` is separate capped training, not preflight.

   Save complete output and status; never use `exit` or let one failure stop a guarded sequence.
   `ACCEPTED` is the receipt. `REJECTED` and its diagnosis are advisory evidence, never repair
   instructions. The diagnosis is separate from the reader's raw answer and may misstate the source.
   For each miss, compare the probe, expected answer, reader reply, and governing source rule; use
   the diagnosis as evidence, repair the source, then record the changed text. Include the label and
   exact `Answer:` value when checking the raw reply. Never change labels to fit answers; never edit
   a receipt by hand. Never rerun unchanged input. After each repair, rerun the full local
   preflight. Allow up to 5 rewrites; afterward, `record --allow-equal <reason>` is allowed only for
   a never-worse result and cannot override a regression.

   Do not stop the edit. Finish authorized edits and checks despite the missing GPU route, then give
   one exact GPU command for the full batch in a fenced block with its working directory. Save its
   output and status to a unique absolute log path known to the agent. Ask the user to run this one
   command outside the sandbox and signal completion. When they say it is done, read the saved log.
   Never ask them to paste long output. Do not claim the gate passed before checking the log. After
   every target is accepted, run read-only `verify` and the configured final gate once from
   `<agents-root>`:

   ```sh
   log_file='<unique-absolute-log-path-known-to-agent>'
   if bun scripts/evals/index.ts record '<doc-path>' \
     >"$log_file" 2>&1; then command_status=0; else command_status=$?; fi
   printf 'record exited %s; log: %s\n' "$command_status" "$log_file"
   ```
6. **Finalize:** Check frontmatter, structure, links, resources, and policy inheritance.
   Guard/finalize failure: preserve backup/lock; recover or report exact blocker; no false closure.

If a project gate returns a non-blocked action packet, apply its validated required action groups
through the explicit apply route owned by that command. Verify allowed paths and forbidden actions,
then rerun the identical gate. Never display or hand off a safe packet without applying it. A
missing, blocked, ambiguous, or unsafe packet is a repair stop.

Read [evaluation-contract.md](references/evaluation-contract.md) when reviewing, evaluating, or
running the training loop.

## 6. Output & Completion Contract

Return changed files, active package/policy chain, fingerprints and receipts, transactions, links
and resources, checks, owner review, gates, limits, and handoff. Include skill cohesion; instruction
inheritance and preserved edits; and, for training, ledger ids, snapshots, `train select`, gains and
regressions, ratchet, post-change result, and accepted/restored state.

Report exact failures, owners, missing resources, stale receipts, mismatches, gate output, and
repair actions. Scores and partial passes do not close work; training requires an `accepted` or
restored ledger entry. Use `finalGate` in `aidx.json`, otherwise `.agents`'s `bun run test`,
otherwise `bun run test`; run it fully and retain command/result.

## 7. Evaluation Anchors

- **Canonical:** Skill updates use one frozen matrix, RED/GREEN/REFACTOR, a cohesive seven-section
  rewrite, challenge evidence, deterministic validation, prose review, and the configured gate.
- **Instruction lifecycle:** Policies share owner, evidence, guard, and closeout rules while
  retaining their format and authority.
- **Boundary:** Wrong owner, inactive target, broken inheritance, changed user work, weakened
  assertions or matrices, broken links, missing adapters/resources, stale receipts, ignored
  protected state, detached or filler skill content, or failed gates stop closure; seven headings
  alone prove no cohesion.
- **Training:** `doNotRetry`: rejected attempts of this generation with reason and ids.
- **Challenge:** Preserve uncertainty and delegated judgment; do not impose brittle exact-output
  behavior on skills or instructions that require research, interaction, or owner decisions.
- **Independent verifier:** Quality-engine receipts, deterministic checks, matrix/source
  fingerprints, Markdown token checks, policy and link review, and project gates verify closure.
