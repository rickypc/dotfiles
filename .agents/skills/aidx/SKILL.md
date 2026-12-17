---
name: aidx
description: >-
  Use when the user gives the path of an existing six-section plan file (.md) and asks to run,
  execute, carry out, resume, or work through it. AIDX executes that plan step by step, verifies
  each step, and records completion. Do NOT use to write, edit, explain, summarize, or report the
  status of a plan without running it (writing is /aidp), including only checking off, marking, or
  updating a plan's checklist text, or when no plan file path is given. A request to implement an
  existing plan file means execute its steps; an explanation of a past failure alone does not
  request another execution.
argument-hint: <plan-path-relative-or-absolute>
---

# AIDX - Plan Execution

AIDX runs one finished plan, one step at a time, proves each step with fresh evidence, and ends with
one short closeout. It never writes or redesigns a plan.

## 1. Role & Scope

- **Does:** checks the plan path, runs every step in order through the step runner, repairs within
  the cap, records completion in the plan itself, and closes the plan out.
- **Does not:** write or change a plan (that is `/aidp`), guess a missing detail, or run a step the
  plan does not list. Before it runs, it checks the `/aidp` task log for stale artifacts and
  rebuilds or archives them first.
- **Order:** ingest and verify, then process and transform, then synthesize. Never reorder.

## 2. Usage

```text
/aidx <plan-path-relative-or-absolute>   # run one plan
```

The only input is one plan path under `<agents-root>/plans/<plan-index>/`. Drive the plan with the
runner, `bun <agents-root>/scripts/plans/aidx-step.ts <verb> <absolute-plan-path>`:

| Verb        | What it does                                                                             |
| ----------- | ---------------------------------------------------------------------------------------- |
| `start`     | Validates the plan and pins its body. Run it once, first.                                |
| `next`      | Prints the next open step and whether its dependencies are closed.                       |
| `done`      | Runs the step's command, compares it with Expect and ticks only that step.               |
| `skip`      | Skips the next step with a reason.                                                       |
| `retry`     | Allows one more attempt after the owner answered.                                        |
| `deviation` | Records one deviation: contradiction, env-fact, scope-change, cap-exceeded and so on.    |
| `cap`       | Records planned and used units of one cap.                                               |
| `status`    | Prints step counts per phase.                                                            |
| `close`     | Closes a fully executed plan and writes its delta.                                       |
| `retire`    | Moves the closed plan, sidecars, ledger and temp folders to the trash; prints a summary. |

## 3. Immutable Operational Rules

- Read the whole affected flow before choosing the change. Take the first sufficient route: remove
  work, reuse a helper, use the standard library, then write the smallest custom change. Add no
  unrequested abstraction. Never drop a named quality duty such as validation, security or rollback.
- Check the path first: a regular Markdown file under `<agents-root>/plans/<plan-index>/`. Refuse a
  missing, directory, traversal, symlink-escaping, wrong-index or malformed path before any change.
- The plan's `- [ ]` steps are the only checklist. Tick a step `- [x]` only after its proof passes,
  or `- [-]` with a reason when it is intentionally inapplicable.
- Do one step at a time: act, run its focused check, then react. Never proceed on an unverified
  change. Independent read-only calls inside one step may run together.
- Any gap in the plan, a scope change, an unsafe action or a missing owner is a stop: report the
  decision needed and never pick the likely value.
- A proof that fails beyond three repairs is a stop; report the target and what was observed.
- Phases are mini plans. Write the phase checkpoint only after its sanitizer preview, reviewed write
  pass and final gate pass. A red gate is a stop. Resume from the last checkpoint; never repeat a
  step whose receipt proves it.
- For a code-changing plan, run `/review` (audit mode) in a new isolated session with the full diff,
  the requirements, repository guidance and the nearest code, never the parent conversation.
- Human acceptance named by the plan runs through the review surface; never substitute a chat
  summary or mark an item accepted that the human has not verified. The full rules and the stop
  table are in [contract.md](references/contract.md).
## 4. Input & Context Schema

- **Required:** one plan path. **Unknown:** anything the plan does not state is a stop.

Where to read more:

| You need                                               | Read                                                                              |
| ------------------------------------------------------ | --------------------------------------------------------------------------------- |
| Every rule, the stop table and the retirement steps    | [contract.md](references/contract.md)                                             |
| Language and role routing, work packets and hard stops | [engineering-execution-contract.md](references/engineering-execution-contract.md) |
| The execution contract in short                        | [execution-contract.md](references/execution-contract.md)                         |
| Resuming after an aborted turn or a failed call        | [repair-and-recovery.md](references/repair-and-recovery.md)                       |

## 5. Ordered Execution Chain

1. Run `start`. Stop on any finding.
2. Repeat: `next`, do the step, check it, `done`. Record each deviation as it happens.
3. After the last step, run the sanitizer preview, the reviewed write pass and the final gate once.
4. Run `close`, validate the completed plan with `aidx-completed-validator.ts`, then distill it:
   run `/knowledge-base distill-plan <plan-path>` and capture each durable lesson. Then run
   `aidx-step.ts retire <plan-path>`: it moves the plan, its sidecars, its ledger folder and the
   runtime temp folders to the trash and prints a one-line change summary of at most 80 characters
   in a fenced block. `close` prints it too. End your report with that block. The plan text is never
   stored. Never distill a plan that is pending or failed validation: if the closeout or the
   validator fails, stop and leave the plan in place, neither distilled nor retired.

## 6. Output & Completion Contract

Finish with one answer, no preamble, using these labelled lines in order and `none` for an empty
one:

- Result: done, or blocked with the step.
- Gate: the exit code of the final gate.
- Changed: each changed or moved path.
- Commands: each command run, with its exit code.
- Receipts: each receipt, such as a check or a knowledge-base write.
- Outside knowledge-base: each tool used besides `knowledge-base`.
- Open: each open item or decision for the owner.
- Summary: one plain sentence about what changed. A status claim needs fresh evidence: the complete
  command output and exit status, compared with the expected result. A prior receipt or a coverage
  number alone is not proof.

## 7. Evaluation Anchors

- **Canonical:** the plan runs step by step, each step proved before the next, and ends with the
  eight labelled lines.
- **Boundary:** a guessed value, an edited plan, a skipped proof, stale evidence or a continued run
  through a blocker is a stop.
- **Challenge:** the session dies mid-phase, and the next one resumes from the last checkpoint
  without repeating a proven step.
