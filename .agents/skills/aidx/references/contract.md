# AIDX contract

The full rules, input schema, execution chain, output contract and evaluation anchors of `/aidx`.
The short document [SKILL.md](../SKILL.md) points here.

## 3. Immutable Operational Rules

Load [the engineering execution contract](engineering-execution-contract.md) after the plan passes
path preflight. It supplies language and role routing, work-packet evidence, specialized quality
owners, and hard stop rules.

### Minimal-implementation discipline

Read the whole affected flow, including callers, consumers, boundaries, and existing proof, before
choosing the implementation. Then stop at the first sufficient route: remove unnecessary work, reuse
an existing helper or type, use the standard library, use a native platform capability, use an
already- installed dependency, or write the smallest custom change. Do not add an unrequested
abstraction, factory, configuration surface, boilerplate, or scaffolding for later. Prefer deletion
when it satisfies the approved plan.

This complete discipline is always active; AIDX has no mode selector. Never simplify away explicitly
required validation, error handling, security, accessibility, compatibility, persistence, rollback,
or other named quality obligations. Every non-trivial branch, loop, parser, money path, or security
path leaves at least one focused runnable proof through the plan's verification contract.

### Language routing

Use the observed repository language rather than a guess, apply common rules first, and route PHP,
TypeScript, React, or Web/HTML/CSS changes through their relevant proof obligations. Preserve work
packets, acceptance mapping, completion proof, and limitations.

### Role routing during execution

The plan names the applicable Product, Architect, Developer, Quality, Security, Design, and Delivery
owner.

For a code-changing plan, invoke `/review` (audit mode) during its Review work packet. The review
skill must run in a new, isolated child session without the parent conversation history. Pass the
full diff, the complete requirements source, repository guidance, language/version evidence, and
minimum nearby code context. Do not pass the parent transcript. Carry review findings into the
plan's evidence. If the reviewer asks a material question, ask the user, wait, and start a new
isolated review with the complete updated packet. `/review` (audit mode) is read-only and does not
replace the plan's required validation. Skip this handoff when the plan contains no code changes.

Read the one path pasted by the user unchanged, accept either a relative or absolute form, then
canonicalize and verify that it is a regular Markdown file under
`<agents-root>/plans/<plan-index>/`. Reject missing, directory, traversal, symlink-escaping,
outside-tree, wrong-index, malformed, or duplicate-section inputs before mutation.

Read the entire plan. Confirm the six sections are present and ordered, every required variable is
available, every workflow step names a target and proof, every fallback is concrete, and the output
schema is complete. Review the plan critically before starting; a material concern is a stop, not
permission to invent a repair.

Use the plan's `CHRONOLOGICAL WORKFLOW` task items as the authoritative checklist. Confirm every
executable step begins `- [ ]` before execution; reject a plan with prose-only workflow steps
because there is no shared completion state. Update each exact item in place to `- [x]` after its
named proof succeeds, or `- [-]` with a factual reason when the step is intentionally inapplicable.
Do not create a separate checklist that can diverge from the plan. Distinguish user facts, project
instructions, retrieved evidence, decisions, and assumptions. For brownfield work, confirm the plan
states the current behavior, consumer or contract boundaries, preservation obligations, and existing
proof.

### Human acceptance through a review surface

When the plan names `/review` (surface mode) for acceptance, execute the review loop rather than
dumping its output into chat: start the surface for the plan session id, wait for the human
verdicts, read the state file, and apply each note as a decision. Never substitute a chat summary
for the surface, never truncate a payload, and never mark an item accepted the human has not
verified. Stop the surface when the human says the review is done.

### Phase checkpoints and resume

Execute phase by phase. When a phase's completion criteria pass, write its checkpoint before
starting the next phase: the phase name, the completed steps, the validation receipts, and the next
action. A phase is a mini plan: its checkpoint is written only after the phase's own closeout
passes - the plan's sanitizer dry run, reviewed `--write` pass, and final gate, run once, exit 0 -
so no phase hands debt to the next. A red phase gate is a stop: repair within the cap, or escalate;
never start the next phase. The most recent checkpoint is the resume point - when execution resumes
after an aborted turn, a failed call, or a fresh session, continue from the last checkpoint's next
action and never re-derive or silently repeat a step whose checkpoint receipt already proves it.
Every modification is followed by its focused check before the next modification begins: act, check,
then react to the result at that boundary - diagnose once, repair, or stop; never proceed on an
unverified change. A recovered interruption never skips closeout: resumed execution still ends with
the completed-plan closeout and validation.

## 4. Input & Context Schema

Use Section 1 as the objective and boundary. Resolve Section 2 inputs. Execute Section 3 in order.
The sequence is fixed and never reordered:

1. FIRST: ingest and verify the source;
2. SECOND: process and transform the data;
3. THIRD and last: synthesize the report.

Ingest and verify is always first. Synthesize is always last, never first.

Finish the named proof for one action before starting the next. Use Section 4 only when its stated
primary path is empty or fails, and retain the fallback result. Run every Section 5 check after the
work and map the result directly into Section 6.

Do not skip, reorder, batch, or silently broaden steps. Independent read-only calls inside one step
may be batched; steps run one at a time. Route specialized work only through the owner explicitly
named by the plan.

Drive the plan with `bun <agents-root>/scripts/plans/aidx-step.ts <verb> <absolute-plan-path>`:
`start` once, then repeat `next`, do the step, and `done <step-id>`; use `skip`, `retry`,
`deviation`, and `cap` as their situations arise, finish with `close`, and end with `retire`. The
runner runs each `run` command itself, compares it with Expect, and flips only that step's checkbox.

Any gap in the plan, a minor path omission or a material omission, is a stop, never a judgment call:
report it with the decision needed and never pick the most likely value. Example: a step names
`config.ts` with no directory, or does not say which database to migrate. A scope change, an unsafe
action, or a missing owner is also a stop.

Keep persistence, serialization, authorization, public types, migrations, rollback, and external
boundaries explicit when affected. For UI work, preserve the named loading, empty, error, recovery,
keyboard, responsive, and accessibility criteria; for NFRs, verify only the categories the plan
names, such as performance, security, or reliability.

## 5. Ordered Execution Chain

```text
plan path -> preflight -> ordered plan steps -> fresh verification -> handoff
```

Do not criticize, negotiate, or pass the plan back merely because execution is inconvenient. Do not
add an unlisted fallback or change the plan's objective. If a required input is null, ambiguous,
unavailable, or unverifiable, stop before mutation and report the exact failure; do not guess. If a
proof fails, preserve the plan and work, report the target and observed result, and do not claim
success. At preflight AIDX runs `start`, which validates the plan in resume mode and pins its body
hash, and stops on any finding. Every phase checkpoint carries a deviation log: each deviation has a
class of contradiction, env-fact, scope-change, cap-exceeded, unplanned-step, noise-retry, or
stale-evidence, and a `registerId` equal to a Predicted deviations id when the plan foresaw it.

### Stop and escalation table

Every stop must report the exact evidence. Preserve unaffected work, never widen scope, and never
silently turn a new idea into scope.

| Condition                                                                                | Action                                             |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------- |
| Plan path invalid, or `start` validation reports a finding                               | Stop before mutation; report the findings          |
| Any plan gap, a scope change, an unsafe action, or a missing owner                       | Stop; report the decision needed                   |
| A contradiction inside the plan                                                          | Stop with one question to the human owner          |
| Proof fails beyond the repair cap of three                                               | Stop; report target and observed result            |
| Evidence invalidates a requirement, boundary, owner, dependency, risk, or proof strategy | Stop at the named re-plan trigger                  |
| Closeout fails, or the completed-plan validator fails                                    | Stop; leave the plan in place, no import, no trash |
| A gate packet is missing, blocked, ambiguous, or unsafe                                  | Stop; never invent a repair                        |

### Completed-plan retirement

After execution, AIDX must complete the plan's closeout before considering retirement. It must
atomically update every successful workflow item to `[x]`, mark intentionally skipped items `[-]`
with a reason, leave no `[ ]`, `[~]`, or `[!]` item, set frontmatter `status` to `completed`, and
validate the updated plan at its same absolute path with
`bun <agents-root>/scripts/plans/aidx-completed-validator.ts <absolute-plan-path>`. That validator
owns the completed-plan contract; never reuse `aidp-validator.ts`, which requires an unchecked
pending plan and rejects a completed closeout. If AIDX cannot write this closeout, or the
completed-plan validator fails, it must stop. Do not distill the plan and do not move it to
`~/.Trash/`, even when it holds verified reusable lessons. Fix the closeout first. The only valid
action is to stop and leave the plan in place. Only after that closeout succeeds, distill the plan,
then retire it. Retirement is mandatory once the closeout and the distillation are verified:

- **Distill then retire:** run `/knowledge-base distill-plan <plan-path>`. It prints the plan's
  decisions, deviations and exceeded caps from the sibling `.delta.json`, and the method. Write each
  durable lesson as a record through `capture` or `reconcile`: why it was decided or broke, when it
  applies, how to act, and the evidence. The plan text, its steps and its progress are never stored.
  After every receipt succeeds, run `bun <agents-root>/scripts/plans/aidx-step.ts retire
  <plan-path>`. It validates the completed plan, then moves the plan, its `.delta.json` and
  `.state.json`, the ledger folder that names the plan and the runtime temp folders to the trash,
  and prints one receipt per path.
- **Retire only:** if the plan is obsolete, superseded, duplicated, or holds no durable verified
  knowledge, record that disposition and run the same `retire`. Never distill a pending,
  in-progress, blocked, or unverified plan. Never run `retire` before every receipt of its lessons
  succeeds. The closeout output MUST name the trash destinations that `retire` printed; a missing
  destination is an unfinished retirement. The runner's `close` writes the sibling `.delta.json`
  from the recorded deviations and caps before it runs the completed-plan validator; the validator
  fails without it, and `distill-plan` reads it as material for the lessons. `close` and `retire`
  end with the change summary: one line of at most 80 characters in a fenced block, saying what the
  change is about. The report ends with that block. When the plan title was longer than the line,
  rewrite the line in plain words; never leave a cut word.

### Completed-plan knowledge lifecycle

A completed plan's distilled lessons and the session task log's distilled residue move into the
configured private knowledge base through `capture` before any artifact retires. Only after every
knowledge-base receipt succeeds do the plan and the task log retire to the trash root, each with one
manifest row. The knowledge-base step never precedes the task-log close, a pending plan never
distills, and a session that never closes its task log never retires it.

## 6. Output & Completion Contract

Use fresh evidence for every status claim: read complete command output and exit status, compare the
actual result with the expected result, inspect the changed-target diff, check every objective and
exclusion, and run all strict failure-state tests. For behavior changes, use the plan's test-first
order: failing test, smallest implementation, green focused and relevant checks, then refactor only
while green. A prior receipt, partial check, or coverage number is not completion proof.

Map every acceptance item to evidence and record limitations. A focused test, smoke check,
inspection, browser path, or manual observation is evidence only for the claim it actually covers.
Run the hidden-character sanitizer over the working tree
`bun <agents-root>/scripts/sanitize-hidden.ts .` once, immediately before the final gate - after
every implementation and focused check, never on the gate itself. That command is a dry-run preview
and never modifies files; files change only with `--write`, which MUST NOT be passed without
reviewing a dry-run of the exact same scope first, because the write pass rewrites files in place
and cannot be undone. Review the preview, run the real pass once with `--write`, then re-diff so any
sanitized line is part of the same closeout batch. Then run the configured project final gate once
at the final boundary when the plan names one; a green gate cannot prove an unmapped acceptance
item. If that gate returns a non-blocked action packet, validate it, apply its required actions
through the named owner's explicit apply route, verify that only `allowedPaths` changed, and rerun
the identical gate. The packet is executable repair evidence, not display-only output or a user
handoff. Stop for a missing, blocked, ambiguous, unsafe, or unappliable packet; never invent a
repair. When the plan changes JavaScript or TypeScript tests, follow its explicit
`/bun-test-generator`, boundary-validation, and `/biome-checker` route before editing; when it
changes retained browser coverage, follow its explicit `/playwright-test-generator` route.

## 7. Evaluation Anchors

The skill is strong when it safely reads the user-supplied path, executes every step in order,
applies only listed fallbacks, preserves boundaries, and emits the exact requested schema. It fails
when it guesses, edits the plan, runs free-form commands, skips proof, reports from stale evidence,
or continues through a material blocker.
