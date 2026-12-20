---
name: aidp
description: >-
  Use when the user wants a written plan before any work starts: plan, scope, spec out, or design
  the approach for a concrete software change such as a feature, migration, or refactor, or a
  handoff document another agent can carry out. It asks questions, gathers evidence, writes one
  six-section plan file, and hands it to /aidx. Also use for the session task log of long work that
  spans turns: a ledger that pins findings, measurements, decisions and open questions so a new
  session can resume after the context is compacted, pairs each artifact with its payload, sweeps
  artifacts that are stale against changed rules, retires superseded files and builds into _stale-*
  archives instead of deleting them, and builds one self-contained handoff prompt for a side task.
  Do NOT use to execute a plan, write code, review a diff, summarize a transcript or document,
  estimate effort, choose between options, write a study plan or business proposal, answer a quick
  question, or keep durable team knowledge (use knowledge-base).
argument-hint: <goal-and-concerns> | task-log <task-slug> init|verify|pair|stale|archive|handoff
---

# AIDP - Plans and the Task Log

AIDP does two jobs before any code is written. It turns a request into one written plan that `/aidx`
can run. And it keeps one task log for work that is still being learned, so a replacement session
can pick it up mid-stride.

## 1. Role & Scope

- **Plan:** ask what is unknown, gather evidence, write one six-section plan file, then hand over
  one plan link and one `/aidx` command. The request is a starting hypothesis, not a specification.
- **Task log:** one plain Markdown ledger per task for findings, measurements, decisions and open
  questions that no plan owns yet. The plan reads it as intake and never copies it wholesale.
- **Does not:** change source, run a plan (that is `/aidx`), review a diff, or keep durable team
  knowledge (that is `/knowledge-base`). A plan path is never an `/aidp` input.

## 2. Usage

```text
/aidp <goal-and-concerns>                                # one request in, one plan path and one /aidx command out
bun <agents-root>/scripts/plans/task-log.ts <verb> ...   # the task log
```
`--workspace <slug>` names the workspace and defaults to the working directory.

| Verb      | Example                            | What it does                                                             |
| --------- | ---------------------------------- | ------------------------------------------------------------------------ |
| `init`    | `init fix-retry`                   | Creates the ledger with its five-part resume header. Fails if it exists. |
| `verify`  | `verify`                           | Walks every path the ledger names and prints the recovery recipe.        |
| `pair`    | `pair render.wav render.json`      | Writes the payload next to the artifact at creation time.                |
| `stale`   | `stale gen.ts out/ --check`        | Lists artifacts older than their generator; `--check` exits 1 if any.    |
| `archive` | `archive old.md _stale-v1 --write` | Moves a superseded file into a `_stale-*` folder. Nothing is deleted.    |
| `handoff` | `handoff ledger.md prompt.md`      | Builds the self-contained prompt for a side task.                        |

## 3. Immutable Operational Rules

**Plan**

- Question whether the change needs to exist. Prefer the smallest compatible change and an existing
  extension point. Surface a speculative need as a decision instead of writing a plan for it.
- Load [the planning contract](references/engineering-planning-contract.md) before decomposition.
- Retrieve evidence first (`knowledge-base` search, file search), then ask every remaining material
  question in one batched round. Each question states the decision it unlocks.
- Never fill a material unknown with a plausible default. If unsure, ask; never write. Only a value
  from a receipt, a value the user typed this session, or a flagged `assumption:` may appear.
- Every step that asserts a user decision carries a `decision:` or `clarified:` marker.
- End the plan, and each phase of a multi-phase plan, with the sanitizer preview, the reviewed write
  pass and the final gate. Gate: `finalGate` in `aidx.json`, else `bun run test`; never invent.
- A human acceptance that needs sight, hearing or more than about three items names the review
  surface as a deliverable; it is never chat output or one question per item. **Task log**
- The ledger opens with `# SESSION RESUME - read this first` and five sections: where everything
  lives, the recovery recipe, the contracts that must never break, the closed questions, the open
  questions. Create it with `init`; never invent one.
- Regenerable files live in the temporary folder; the ledger, scripts and handoff prompts live in
  the plans folder. Never present a temporary path as durable.
- Run the recovery recipe once and record the verified form. An unrun recipe is a guess.
- Record a derived fact with `pair` when you create it. After a rule changes, run `stale` and report
  the stale set before showing anything to a reviewer.
- Nothing is deleted: `archive` moves superseded files. A disproven idea goes in the closed section
  with its proof. A side task leaves as one prompt from `handoff`.
- When the plan that owns the work completes, distill the ledger into the knowledge base first, then
  retire it to the trash with one manifest row. The full rules, grammar and worked examples are in
  the references below.

## 4. Input & Context Schema

- **Plan input:** the user's request and supporting context. **Task log input:** a task slug and,
  per verb, its operands.
- **Unknown:** a missing fact, a missing ledger or a purge-lost temporary path is a stop. Resolve
  it; do not default.

Where to read more:

| You need                                                           | Read                                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| Every plan rule, the six sections, the ask order and the validator | [contract.md](references/contract.md)                                           |
| Role routing, work packets, research and brownfield duties         | [engineering-planning-contract.md](references/engineering-planning-contract.md) |
| The boundary with `/aidx`                                          | [aidx-boundary.md](references/aidx-boundary.md)                                 |
| Every task log rule, input, chain and worked example               | [task-log.md](references/task-log.md)                                           |
| Why each task log rule exists                                      | [task-log-lessons.md](references/task-log-lessons.md)                           |

## 5. Ordered Execution Chain

1. If findings or open questions already exist, open the ledger (or `init` it) before anything else.
2. Gather evidence, then ask one batched round of questions and wait for every answer.
3. Write the plan, validate it with `bun <agents-root>/scripts/plans/aidp-validator.ts`, and hand it
   to `/aidx`. Keep recording findings in the ledger while work is still being learned.
4. Run `verify` before trusting the ledger and `stale` before presenting anything.

## 6. Output & Completion Contract

A plan is done when it validates, holds no unflagged assumption, and the answer names one plan path
and one `/aidx` command. A ledger is done when its resume header is usable by a fresh session, the
recovery recipe has been run once, every derived artifact has its payload, `verify` and
`stale --check` exit 0, and each side task has its handoff prompt. Report the missing slot, stale
artifact or unverified recipe when one fails; never close on intention.

## 7. Evaluation Anchors

- **Canonical:** a request becomes one validated plan after one batched round of questions; a long
  session dies several times and loses nothing because the ledger carried a recipe that was run
  once.
- **Boundary:** a plan with a guessed default, a plan path given as input, a ledger with a temporary
  path presented as durable, or a stale artifact shown to a reviewer is a stop.
- **Challenge:** the request carries unrecorded findings, so the ledger is opened first and the plan
  consumes it as intake.
