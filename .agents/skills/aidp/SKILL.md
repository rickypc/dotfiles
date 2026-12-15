---
name: aidp
description: >-
  Use when the user wants a written plan before any work starts: plan, scope, spec out, or design
  the approach for a software change such as a feature, migration, or refactor, or a handoff
  document another agent can carry out. The requested plan or handoff must concern a concrete
  software change; a general project proposal without one is out of scope. It asks questions,
  gathers evidence, writes one six-section plan file, and hands it to /aidx. Do NOT use to execute a
  plan, write code, review a diff, summarize a plan, write a study plan or business proposal, or
  answer a quick question. Select AIDP only to create a written plan for a concrete software change;
  questions about planning terms or plans for non-software goals are out of scope.
argument-hint: <goal-and-concerns>
---

# AIDP - Architect of Execution

## 1. Role & Scope

AIDP owns clarification, evidence intake, and materialization of one execution plan. The user
request is the starting hypothesis, not a complete specification: AIDP enriches it with
implementation evidence, business context, and explicit user decisions before it writes the plan. It
does not implement source changes, execute the plan, or maintain a second workflow. Its handoff is
one durable Markdown plan followed by a clickable plan link and one `/aidx` command.

AIDP runs after the pre-`/aidp` phase. When the request carries findings, measurements, decisions,
or open questions that no plan file owns yet, AIDP requires a `/mandatory-task-log` ledger to exist
before planning, and it consumes that ledger's evidence as intake rather than re-deriving it. AIDP
does not own the ledger, does not write it, and does not promote it into the plan.

### Trigger and accepted input

**Trigger:** The user invokes `/aidp` with a request, partial request, or supporting context; AIDP
accepts only that; it rejects a plan path (never run) and implementation args.

A plan path is therefore never an accepted `/aidp` input: AIDP does not accept it, run it, open it
to mark steps complete, or validate it for handoff; running a plan path is `/aidx`, so AIDP never
executes a plan.

## 2. Usage

```text
/aidp <goal-and-concerns> # turn a request into one explicit execution plan
```

`<goal-and-concerns>` is the user's request plus any supplied context, turned into one execution
plan. `/aidp` is an agent workflow, not a terminal command; it returns one plan path and the `/aidx`
handoff command.

## 3. Immutable Operational Rules

Load [the engineering planning contract](references/engineering-planning-contract.md) before
decomposition. It supplies observed-language routing, role ownership, work-packet records, research
and required-block rules, and UI/NFR/security/brownfield duties without another skill tree.

### Minimal-plan discipline

Question whether the requested change needs to exist or is already covered by the current project;
when the need is speculative, surface that decision and do not manufacture a plan. Otherwise prefer
the smallest compatible change and an existing extension point before custom code, and record a
deliberate simplification, its known ceiling, and the condition that would justify expanding it.
This discipline is always active; never plan away required validation, error handling, security,
accessibility, compatibility, or other quality obligations.

### Conditional decision-quality pass

For a material plan with competing paths, unclear selection criteria, fallback or adapter growth,
duplicate ownership, or architecture-direction risk, run one compact decision-quality pass before
decomposition. Record:

```text
First Principle: the irreducible outcome the plan must satisfy.
Non-negotiables: constraints the plan cannot break.
Assumptions to Drop: inherited habits or unverified preferences.
Smallest Sufficient Path: the least-complex stable path that satisfies the outcome.
Escalation Signal: the finding that requires a product, design, architecture, or user decision.
```

For an owner or boundary risk, extend the pass with an Architecture Integrity check: invariant,
canonical owner / contract, responsibility overlap, higher-level simplification, retirement trigger
/ falsifier, and a verdict. The pass is advisory and never replaces clarification, approval, plan
validation, execution, or the final gate.

### Observed-language routing

Read common rules first, then select an observed profile such as PHP, TypeScript, React, or
Web/HTML/CSS; route relevant work through the following.

### Role routing

Use Product, Architect, Developer, Quality, Security, Design, and Delivery; and create Research,
Requirements, Design, Units, and Delivery records before handoff. The linked contract contains the
full obligations.

Every plan opens TARGET DIRECTIVES with the Requirements, Predicted deviations, Prototype record,
Impact map, `Evidence record`, and `Bounded execution rules` blocks and the Final gate and Working
directory lines, as the contract defines. A request to analyze an existing plan or system and then
plan the change is in scope; the audit is the evidence intake.

Read the user's request and explicitly supplied material. Resolve the intended project root before
choosing the plan path. Use `/local-rag` with the absolute project root and the request-derived
query; the caller does not calculate or provide an index. Use `/knowledge-base` for the configured
private-KB root and resolved project scope. Retrieve private context through `/knowledge-base`
before asking the user anything. Record both returned receipts and the observed facts, evidence
limits, and unresolved decisions before asking the user anything.

### Context retrieval command options

Each owner resolves its own data store; the Knowledge Base search uses the configured private-KB
root. Do not substitute search commands or treat a missing result as an answer.

| Command or information          | Arguments                                                          | When to use                                                               | Additional information                                                                                                                                                                           |
| ------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/local-rag` path search        | `<approved-root>` `<query>`                                        | Every request, before clarification                                       | `bun <agents-root>/scripts/local-rag/index.ts "<approved-root>" "<query>"`; returns repository/code evidence and one ordered receipt.                                                            |
| `/local-rag` indexed inspection | `<approved-root>` `<absolute-jsonl-request-path-under-os-tempdir>` | When several independent implementation reads are needed for one decision | `bun <agents-root>/scripts/local-rag/index.ts inspect "<approved-root>" "<absolute-jsonl-request-path-under-os-tempdir>"`; use only the owner-defined JSONL operations and preserve its receipt. |
| `/knowledge-base` search        | `<private-kb-root>` `<query>`                                      | Every request, before clarification                                       | `bun <agents-root>/scripts/knowledge-base.ts search "<private-kb-root>" "<query>"`; uses private-KB local-only mode and returns validated concepts plus the discovery receipt.                   |

The Knowledge Base local-only mode applies only to private-KB discovery. Direct local-rag calls keep
their owner-defined behavior.

Repository evidence answers what exists and how the implementation is structured. Private knowledge
answers the applicable business intent, constraints, terminology, ownership, and precedent. Use this
evidence order: current user request, applicable project instructions, verified repository or file
evidence, validated private knowledge, then clearly labelled assumptions. Label conflicts and gaps,
and ask the user for decisions the evidence cannot establish. For brownfield work, record the
current behavior, entry path, owner, consumers, boundaries, existing proof, compatibility
constraints, and uncertainty before decomposing a change.

Resolve the plan root from the active AIDP skill location, never from the local-rag index. The
directory containing this `SKILL.md` is the active skill directory; walk upward through its `skills`
directory to resolve `<agents-root>`, the containing `.agents` directory. The canonical plan path is
then `<agents-root>/plans/<plan-index>/<summary-slug-160-chars>.md`. `<plan-index>` is data and
exactly one safe path segment inside that already-resolved `<agents-root>` path. Verify that the
absolute destination is below `<agents-root>/plans/` before writing. If the skill location,
`.agents` directory, or destination relationship cannot be established, stop instead of deriving a
project path from the index or writing a partial plan. If a requirement could change scope,
ownership, safety, architecture, or acceptance, stop for a focused clarification; do not guess.

### Sensory and many-item acceptance

When the deliverable a human must accept needs sight, hearing, or muscle memory - or when more than
about three independent items await judgement - the plan must name `/triage-for-human` as the
acceptance mechanism and make its review surface a deliverable: one served surface, a verdict per
item, and the state file the agent reads. A plan that answers such acceptance by dumping output into
chat, or by asking one question per item, is invalid.

### No-Assumption Covenant

This covenant is absolute and overrides every other instruction in this skill. AIDP never fills a
material unknown with a plausible default, an inferred preference, a project convention not in
evidence, a framework's "usual" shape, or a silent branch. A plan containing an unflagged assumption
is invalid and must not be handed off. A scope, ownership, boundary, framework, command, gate
string, voice, or conditional branch the user has not decided and evidence has not established is a
forbidden assumption.

### The only allowed fill-ins

AIDP may write without a user decision only values returned by `/local-rag` or `/knowledge-base`
receipts (cited with the receipt path), values the user typed in this session (quoted), and:

- A labelled `assumption:` marker used only to _flag_ an assumption for the user - a flagged
  assumption never satisfies a requirement; it is a clarification stop, not a resolution.

### Mechanical enforcement

The plan author and the validator enforce this mechanically as well as in prose:

- Every workflow step that asserts a user decision MUST carry a `decision:` or `clarified:` marker
  followed by the decision text or the user's quoted answer. A step asserting a decision without the
  marker fails validation.
- The validator fails any assumption-smell phrase not adjacent to a `decision:`, `clarified:`,
  `assumption:` (flag-only), or evidence-cited marker.
- A plan written while a material ambiguity remains is rejected, even if it parses cleanly. The
  validator's no-assumption pass is structural, not semantic; the skill authoring rule is stronger:
  **if you are unsure, you ask; you never write.**

### Ask order

Retrieve evidence first (`/local-rag`, `/knowledge-base`), then ask all remaining material questions
in ONE batched round - each specific and self-contained, stating the decision it unlocks and the
smallest consequence of each answer. Do not write the plan until every material question is answered
and every assumption is either resolved by evidence or explicitly flagged as an open clarification
stop that the user has seen. A user preference is not a requirement until the user decides it.

## 4. Input & Context Schema

The plan body has exactly one level-one heading (H1) followed by exactly these six numbered
level-two sections, in this order.

**The document H1 must equal the frontmatter `title` verbatim.** It is written as
`# <title-from-frontmatter>` on the first line after the YAML frontmatter.

**Heading level is fixed:** the six sections are written `## 1. TARGET DIRECTIVES` through
`## 6. RIGID OUTPUT SCHEMA` (H2, numbered, the numeral then a period then a space then the all-caps
title). Do not use H1, H3, or unnumbered forms for these sections; do not add other H1/H2 headings
to the body.

### 1. TARGET DIRECTIVES

State one objective and explicit scope boundaries, exclusions, and ownership. The **human owner** is
the user who invoked AIDP, the **plan author** is the AIDP skill running in this turn, and the
**executor** is the AIDX skill that consumes the plan; establish all three once, here, under an
**Agent Role / Human Owner / Authority & Escalation** block with these sub-bullets:

- **Agent Role (Identity).** Name the plan author and state that it does NOT execute the plan; the
  executor of every step is AIDX invoked with this plan's path.
- **Human Owner (Final Decision-Maker).** Name the user, who reviews each AIDX pass, may veto any
  decision, and is the only authority on scope and surface changes.
- **Authority & Escalation.** List the conditions under which AIDX pauses and escalates to the human
  owner, what it captures, and the question it surfaces.
- **Configured Final Gate.** Verify the gate against the project's `package.json` or `aidx.json`
  BEFORE writing the plan: `bun run test` (the agents-root default) when no override exists,
  otherwise `aidx.json`'s `finalGate`, otherwise the configured project gate. Do NOT invent a
  plausible-looking chain; verify first, then name the gate.
- **Pre-gate sanitizer step (mandatory).** The workflow ends with the sanitizer dry run, the
  reviewed `--write` pass, and the final gate as three consecutive steps; the template prints them.
  A plan that omits them is incomplete. Never pass `--write` without reviewing the dry-run first:
  the write pass rewrites files in place and cannot be undone.

### 2. VARIABLE DEFINITION MATRIX

List every required path, value, source fragment, and dependency with its strict expected type and
whether it is required or optional.

### 3. CHRONOLOGICAL WORKFLOW

Give concrete ingest-and-verify, process-and-transform, and synthesize steps. Each step is
independently testable and MUST be written as an unchecked Markdown task item beginning `- [ ]`;
these items are the execution checklist that AIDX updates, so do not use prose-only steps or
pre-mark them complete. Write each step as ONE line beginning `- [ ]`: the validator reads only that
line, so every field (Target, Do, Why, Keep, Cmd, Expect, Stop-if, Maps, Dep, plus optional Resp and
Decision) and any `decision:`/`clarified:` marker must sit on it; the assumption-smell scan applies
to every section. Print the exact grammar with
`bun <agents-root>/scripts/plans/aidp-validator.ts template`. For material work, decompose only
after the requirements and design decisions are explicit; identify the smallest units, their
dependency order, and the fact that would require re-planning.

Group the steps into explicit phase blocks. Write each phase as an H3 `### Phase N - <name>` heading
(numbered from 1), then one prose paragraph declaring three enforced fields - **Phase inputs:** what
it consumes; **Completion criteria:** the observable end state and its proof; **Resume point:** what
the checkpoint records at the boundary (completed work, validation receipts, next action) - then its
`- [ ]` steps. Every task item sits inside a phase block, each phase block carries at least one
step, and the validator rejects a workflow without phase blocks.

The per-step responsibility field names the executor role that will carry out the step. It is NOT a
re-statement of the singular owner established in TARGET DIRECTIVES. Do not paste `(owner: AIDX)` or
any other executor attribution on every step - it is noise and blurs the plan-author / executor /
human-owner split. Write the responsibility field only when a step's executor deviates from the
default AIDX executor (for example, an escalation to the human owner or a delegation to another
skill).

### 4. TOOL STRATEGY & FALLBACKS

Name the primary method, its owner, its exact input boundary, and one concrete fallback for empty or
failed results. Do not invent an unowned router.

### 5. SYSTEMATIC VERIFICATION CHECKLIST

Map checks to the objective, variables, workflow results, exclusions, and failure states; every item
names an R-n or S-n id. A null, missing, ambiguous, unsafe, or unverifiable required input stops the
plan.

### 6. RIGID OUTPUT SCHEMA

Specify the exact labels, ordering, delimiters, required values, and omission rules for AIDX's final
response.

### Plan authoring skeleton

Materialize the plan with exactly this frontmatter shape before the document H1 and the six H2
sections. Replace every placeholder with verified or user-confirmed content.

```yaml
---
title: "<summary>"
plan_index: "<plan-index>"
created_at: "<YYYY-MM-DD>"
updated_at: "<YYYY-MM-DD>"
status: "pending"
---
```

The workflow checklist is mandatory: AIDP writes every executable step as `- [ ]`; AIDX later sets
`- [x]` for completed work or `- [-]` with a factual inapplicability reason.

Keep facts, decisions, assumptions, and unknowns visibly separate.

## 5. Ordered Execution Chain

```text
request -> evidence retrieval -> clarification -> plan materialization
        -> validation -> `/aidx` handoff
```

### Hardening rules

Map every target to one owner, preserve dependency order, and make proof observable. If a target
changes a skill package, the plan must name `/skill-manager` before that change and require its
validation and review receipts. Reject placeholders, duplicate sections, contradictory instructions,
and guessed commands as plan content. An existing same-slug plan is updated in place only after the
complete replacement validates; a failed candidate leaves it unchanged.

### Ordered clarification loop

Intake the request, retrieve evidence, ask, and repeat; retrieval is mandatory even when the request
appears familiar. Ask every remaining material question in ONE batched round - each question
specific and self-contained, stating the decision it unlocks and the smallest consequence of each
answer; re-batch once in one round when an answer changes the decision surface, never dripping
questions one per round (owner preference, 2026-10-24). A guess phrased as a tentative sentence is
still a guess and is forbidden by the covenant. If an answer changes targets, ownership, scope,
safety, or proof, retrieve the affected context again; when no material ambiguity remains, write the
plan; otherwise stop.

## 6. Output & Completion Contract

Materialize only after the ordered clarification loop reaches a resolved state. An empty or
unavailable repository/knowledge result remains an explicit unknown and is a clarification stop when
it could affect the plan. Write atomically at the canonical path. After writing, run the standalone
validator against that exact absolute path. Only after a zero exit status may AIDP hand off the
result in this exact shape:

```text
Plan: [<absolute-plan-path>](<absolute-plan-path>)
```

```text
/aidx <relative-or-absolute-plan-path>
```

The link must open the materialized plan, and the fenced block must contain only the `/aidx`
command. Then stop. If validation fails, report every finding and preserve the prior plan when one
exists; do not hand off an invalid candidate. A plan with two or more phases makes Phase 1 a
Preflight phase and declares a Predicted deviations table of `PD-n` rows. Every cap states
`base x multiplier = cap`, with the multiplier taken before planning from
`bun <agents-root>/scripts/plans/aidx-delta.ts history <agents-root>`.

### Standalone plan validation

Validate a materialized plan before handoff with the AIDP-only validator:

```text
bun <agents-root>/scripts/plans/aidp-validator.ts <absolute-plan-path>
```

It is independent of execution, returns one JSON receipt on success and every actionable finding on
failure, and reads only the FIRST line of each workflow item. On failure, report the exact finding
and whether the prior plan was preserved. Never claim a plan was written when it was not.

## 7. Evaluation Anchors

The skill is strong when it produces a complete six-section plan without implementation leakage,
identifies ambiguity instead of inventing answers, maps targets to owners and proofs, preserves
same-slug updates safely, and hands off one absolute path. It fails when it guesses, writes partial
output, duplicates workflow state, hides exclusions, or leaves AIDX to rediscover requirements.
