---
title: Held-out validation probe pool, 2026-12-04, epoch 6, for train-protocol
kind: held-out-pool
target: /Users/rhuang/.agents/skills/skill-manager/references/train-protocol.md
---

## Authoring basis

Authored by a fresh session that read exactly the source document
(`skills/skill-manager/references/train-protocol.md`) and its atom map
(`evals/skills/skill-manager/atoms/references-train-protocol.md`) and nothing else. The session saw
no candidate diff, no gate rejection, no receipt, and no existing probe text. Every probe targets an
atom whose `probeIds` carry no `validation-*`, `holdout-*`, or `pool-*` entry, so the existing
hidden and validation splits do not cover it; ids start at `pool-train-protocol-07` because
`pool-train-protocol-01` through `-06` are already used. No probe touches section 8, the `suggest`
verb, its result, or its field order. Correct letters spread across A-D with no letter carrying more
than two of the six probes (A: 2, B: 1, C: 1, D: 2).

## Probes

### pool-train-protocol-07

| Field    | Value |
| -------- | ----- |
| Atom     | `r-e7f0dc87e4` |
| Expected | C |
| Evidence | ``A mixed result is `unstable`: it is never a pass, and the reply lists it so the author can fix the description, the document, or the query.`` |
| Query    | Five blind runs answer one near-miss routing query: three runs answer NO_SKILL and two runs name the skill under test. Under the metric definitions, how is this mixed result classified and handled?<br>A) It passes, because a majority of the runs agreed with the label.<br>B) It is a gain, because some runs stopped naming the skill.<br>C) It is unstable: never a pass, and the reply lists it so the author can fix the description, the document, or the query.<br>D) It is blocked, and every attempt must stop until the query set is extended. |

### pool-train-protocol-08

| Field    | Value |
| -------- | ----- |
| Atom     | `r-552cc8cfa0` |
| Expected | A |
| Evidence | `Regression: any query that passed at baseline and does not pass now, in either split.` |
| Query    | A routing query passed at baseline. After a candidate description is measured, that same query no longer passes. Per the metric definitions, the query is now:<br>A) A regression: any query that passed at baseline and does not pass now, in either split.<br>B) A near-miss, because it stopped naming the skill.<br>C) A retired query, so it is skipped by scoring.<br>D) Unstable, and its result is averaged across the repeated runs. |

### pool-train-protocol-09

| Field    | Value |
| -------- | ----- |
| Atom     | `r-43d9e6d68f` |
| Expected | D |
| Evidence | `The editing agent knows the labels and the intended answer, so it must not answer router prompts.` |
| Query    | While preparing a training measurement, the editing agent is handed one of the router prompts it just wrote. What does the blind-measurement rule require?<br>A) It answers the prompt itself, since it already knows the intended answer.<br>B) It answers only prompts from the train split and skips validation prompts.<br>C) It writes its own answer into the answers file so the run can be reused later.<br>D) It must not answer router prompts; each run gets one fresh child agent that reads only the bundle. |

### pool-train-protocol-10

| Field    | Value |
| -------- | ----- |
| Atom     | `r-78b7b2a7bf` |
| Expected | B |
| Evidence | `A mislabeled query trains the wrong boundary; if the label is wrong, extend the set rather than editing the query.` |
| Query    | During a suite run you find that one near-miss query's label is wrong under the ownership rules. What does the document direct you to do?<br>A) Edit the query's wording until the intended owner wins the runs.<br>B) Extend the set rather than editing the query, because a mislabeled query trains the wrong boundary.<br>C) Remeasure the same catalog once more to confirm the label before editing.<br>D) Report the query as unstable and leave it in the set unchanged. |

### pool-train-protocol-11

| Field    | Value |
| -------- | ----- |
| Atom     | `r-d3d7bcd4f8` |
| Expected | A |
| Evidence | `Retire a query when its label is wrong, when two skills could both own it, or when the document rule it tested was deliberately replaced.` |
| Query    | Which of the following is a documented reason to retire a query?<br>A) Its label is wrong, two skills could both own it, or the document rule it tested was deliberately replaced.<br>B) It produced a gain at baseline, so training it can no longer improve the score.<br>C) It was answered NO_SKILL by every blind run in the latest bundle.<br>D) The skill's description changed, which invalidates the recorded answers. |

### pool-train-protocol-12

| Field    | Value |
| -------- | ----- |
| Atom     | `r-472554a80a` |
| Expected | D |
| Evidence | ``Before each edit, restore the snapshot named by the latest `train select` winner; when there is no winner, restore the baseline.`` |
| Query    | You are about to make the next bounded edit in the candidate loop, and a previous attempt was accepted but not selected as the winner. Which source do you restore first?<br>A) The most recent measured attempt's snapshot, accepted or not.<br>B) Always the baseline snapshot, whatever the ledger says.<br>C) The live file as it stands, since it already holds the best text.<br>D) The snapshot named by the latest train select winner; when there is no winner, the baseline. |
