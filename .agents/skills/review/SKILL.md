---
name: review
description: >-
  Use for review work in two modes. Audit mode reviews existing code changes against their
  requirements and returns evidence-backed findings only: a script collects the uncommitted work or
  everything since a commit, and a fresh read-only child checks every file and hunk. It never
  explains or summarizes a change, writes a pull request description, opens, approves, merges or
  rebases a pull request, posts comments or fixes review comments. Surface mode builds and serves a
  local review page, a list or grid with players and viewers, where a human flags, approves or
  overrides each of many items the agent made, such as audio, images or findings, and writes a note
  for each. Not for reviewing skills (use skill-manager).
argument-hint: >-
  audit <requirements-source> [--from <commit>] [--paths a,b] | surface <items-manifest>
---

# Review

## 1. Role & Scope

This skill moves a judgement between the agent and a human in one of two modes. **Choose the mode
with one rule: if someone asks for findings on code changes against requirements, use audit; if the
human is asked to judge what the agent made, many items or anything that needs the senses, use
surface.** Audit reports and ends. Surface collects a verdict per item that the agent then acts on.
One short text choice is neither mode and stays with the question tool.

## 2. Usage

```text
/review audit <requirements-source> [--from <commit>] [--paths a,b]   # findings on code changes
/review surface <items-manifest>                                      # a web page for a human to review items
```

The audit needs a readable requirements source that states what the change should do. By default it
reviews the uncommitted work; `--from` names a base commit and `--paths` limits the files. The
surface needs an item manifest with a payload for every item.

## 3. Immutable Operational Rules

- Never change the reviewed code or a hosted review. Audit judges; it does not fix.
- The model never runs version control. The `changes` command collects the diff; read source through
  `/knowledge-base`.
- An audit starts only from a readable requirements source. Never infer requirements from the code.
- Always review in a fresh child session with no parent history, and finish every coverage pass
  before one consolidated report. Finding one issue never ends the audit.
- Report only findings backed by evidence, each with its file and changed line. Do not manufacture
  findings to fill a section.
- In surface mode show the full text of every item, render the diff, keep one verdict per item, and
  stop the server only when the human says `done`.
- A rule change invalidates every artifact; rebuild them all before showing any.

## 4. Input & Context Schema

- **Audit, required:** a readable requirements source. **Optional:** the project root, a base
  commit, paths, and context such as acceptance criteria.
- **Surface, required:** an item manifest naming each item's artifact, its payload and what it
  isolates. **Optional:** a state file, a port, experiment groups and variants.
- **Unknown:** missing requirements, an empty change set, an unclear root or an unreadable payload
  is a stop. Ask the smallest question and wait; never guess.

## 5. Ordered Execution Chain

```text
audit:   requirements -> change set -> fresh child -> full coverage -> one report
surface: manifest -> pair payloads -> sweep stale -> serve -> verdicts -> decode -> stop on done
```

1. **Pick the mode** with the rule in section 1.
2. **Audit:** read [audit.md](references/audit.md) and follow its ordered chain.
3. **Surface:** read [surface.md](references/surface.md) and follow its ordered chain.
4. **Close:** an audit ends with its report; a surface ends with the stop receipt after `done`.

## 6. Output & Completion Contract

An audit returns the consolidated findings in two lenses, requirements and repository standards,
each sorted by file path then line, with a finding index and numbered details, plus any scope limit.
It never claims tests passed or approves a change. A surface returns the served URL, the state file
with one verdict per item, the stale-sweep receipt, the stop receipt and the decoded rules.

## 7. Evaluation Anchors

- **Canonical:** an audit has a requirements source and a collected change set, and a fresh child
  returns evidence-backed findings without changing anything; a surface serves many generated items
  and receives one verdict each.
- **Boundary:** missing requirements, an empty change set, a request to explain or summarize a diff,
  or three short text choices stop or route elsewhere.
- **Challenge:** no version control command is run by the model, an unreadable payload renders as
  stale and never as a guess, and a surface stays up until the human says `done`.
- **Independent verifier:** `corpus/skills/review/cases.jsonl` is the frozen matrix.

## 8. Where to read more

| You need                                                | Read                                                              |
| ------------------------------------------------------- | ----------------------------------------------------------------- |
| The audit contract: scope, change set, coverage, output | [audit.md](references/audit.md)                                   |
| The review surface contract and its commands            | [surface.md](references/surface.md)                               |
| The worked lessons behind the surface rules             | [review-surface-lessons.md](references/review-surface-lessons.md) |
