---
title: Held-out validation probe pool, 2026-12-04, for train-protocol
kind: held-out-pool
target: /Users/rhuang/.agents/skills/skill-manager/references/train-protocol.md
---

## Authoring basis

This pool was authored by a fresh session that read exactly two files: the
source document `skills/skill-manager/references/train-protocol.md` and its
atom map `evals/skills/skill-manager/atoms/references-train-protocol.md`. It
saw no candidate diff, no gate rejection, no receipt, and no existing probe
text, so every item below is derived from the document's own sentences alone.

The target atoms are the ones whose `probeIds` carry no `validation-*`,
`holdout-*`, or `pool-*` entry, so the existing hidden and validation
splits do not cover them. This set has no prior `pool-*` id, so the pool
starts at `01`. No probe touches `## 8. Documents and the weak reader`, the
`suggest` verb, its result, or its field order, because a sentence may be
appended to that area.

The six probes were then appended to the comprehension set at
`evals/skills/skill-manager/comprehension/references-train-protocol.json` as
`split: validation`, proven to only grow with `skill-manager ratchet`, bound
to atoms by `skill-manager atoms --write`, and the manifest's `queryIds` and
`queryCount` were synced to 61. Correct-answer letters are deliberately spread
across A, B, C, and D so the validation split keeps no letter above half of its
probes.

## Probes

### pool-train-protocol-01

| Field    | Value |
| -------- | ----- |
| Atom     | `r-56ce772a24` |
| Expected | B |
| Evidence | `- **Winner:** among accepted attempts, highest validation score, then train score, then the earliest attempt.` |
| Query    | Two attempts are both accepted. How is the winner chosen?<br>A) Highest train score, then validation score, then the earliest attempt.<br>B) Highest validation score, then train score, then the earliest attempt.<br>C) The latest attempt wins, because it carries the most repaired content.<br>D) The attempt with the most changed rules wins, so the strongest edit is kept. |

### pool-train-protocol-02

| Field    | Value |
| -------- | ----- |
| Atom     | `r-06b09c2043` |
| Expected | C |
| Evidence | `Do not look up validation query text; it exists to catch overfitting, not to guide edits.` |
| Query    | While editing a document, what may be done with the validation query text?<br>A) Read it to confirm the edit targets the hidden coverage.<br>B) Read it after two failed attempts, since the retry loop then needs it.<br>C) Do not look up validation query text; it exists to catch overfitting, not to guide edits.<br>D) Read it only to check that the labels still match the source. |

### pool-train-protocol-03

| Field    | Value |
| -------- | ----- |
| Atom     | `r-d45af544ab` |
| Expected | D |
| Evidence | `A changed set blocks every attempt until it is extended and re-baselined, so a metric cannot be weakened to pass.` |
| Query    | A query set changes and no new baseline has been recorded. What happens to the pending attempts?<br>A) They proceed, and the change is recorded with the next accepted attempt.<br>B) They proceed only when the change adds queries and removes none.<br>C) They are cancelled permanently, because the run is invalid.<br>D) Every attempt is blocked until the set is extended and re-baselined. |

### pool-train-protocol-04

| Field    | Value |
| -------- | ----- |
| Atom     | `r-3deafff4aa` |
| Expected | A |
| Evidence | `Read the DIAGNOSIS block: each failing probe, its source rule, and the weak reader's own view.` |
| Query    | A record returns a DIAGNOSIS block. What must the editor extract from it before the next edit?<br>A) Each failing probe, its source rule, and the weak reader's own view.<br>B) Each failing probe and the exact replacement sentence the reader wants.<br>C) The source rule only, and the label the reader guessed.<br>D) Each passing probe, so the edit preserves what already works. |

### pool-train-protocol-05

| Field    | Value |
| -------- | ----- |
| Atom     | `r-e1327abc06` |
| Expected | C |
| Evidence | `Gains are impossible, so append harder near-miss queries (neighbor skills' scopes, shared verbs, ambiguous phrasing), `ratchet` them, and record a new baseline.` |
| Query    | The routing split can gain nothing more. What is the required next action?<br>A) Stop the loop and report the split as optimal.<br>B) Delete the near-miss queries that already pass to widen the remaining headroom.<br>C) Append harder near-miss queries covering neighbor scopes, shared verbs, and ambiguous phrasing, ratchet them, and record a new baseline.<br>D) Re-run the same bundle until a gain appears. |

### pool-train-protocol-06

| Field    | Value |
| -------- | ----- |
| Atom     | `r-00a1ecb78d` |
| Expected | B |
| Evidence | `A probe the strong reader answers differently is wrong or ambiguous: fix it before the first baseline, or retire it afterwards.` |
| Query    | The strong reader answers a probe differently from the recorded label. What does the document require?<br>A) Keep the label and record the probe as a known disagreement.<br>B) Fix the probe before the first baseline, or retire it afterwards with a written reason.<br>C) Re-word the option text so the recorded label becomes the only defensible answer.<br>D) Replace the probe with one the strong reader answers as the label says. |

