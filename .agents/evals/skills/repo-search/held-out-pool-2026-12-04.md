---
title: Held-out validation probe pool, 2026-12-04, for repo-search
kind: held-out-pool
target: /Users/rhuang/.agents/skills/repo-search/SKILL.md
---

## Authoring basis

This pool was authored by a fresh session that read exactly two files: the
source document `skills/repo-search/SKILL.md` and its atom map
`evals/skills/repo-search/atoms/SKILL.md`. It saw no candidate diff, no gate
rejection, no receipt, and no existing probe text, so every item below is
derived from the document's own sentences alone.

The target atoms are the ones whose `probeIds` carry no `validation-*`,
`holdout-*`, or `pool-*` entry, so the existing hidden and validation
splits do not cover them. The pool follows the repository's
`pool-<skill>-NN` id convention and starts at `02` because
`pool-repo-search-01` is already taken by the multi-token pipeline probe.

The six probes were then appended to the comprehension set at
`evals/skills/repo-search/comprehension/SKILL.json` as `split: validation`,
proven to only grow with `skill-manager ratchet`, bound to atoms by
`skill-manager atoms --write`, and the manifest's `queryIds` and
`queryCount` were synced to 56. Correct-answer letters are deliberately
spread across A, B, C, and D so the validation split keeps no letter above
half of its probes.

## Probes

### pool-repo-search-02

| Field    | Value |
| -------- | ----- |
| Atom     | `r-3bbc11fa1d` |
| Expected | B |
| Evidence | `The unified response is the `data` of the shared CLI envelope (`ok`, `command`, `data`, `diagnostics`, `exitCode`); read `status` and `results` from `data`.` |
| Query    | A caller reads one wrapper response and wants the search status and the located results. Where do they live, and what is the unified response?<br>A) They are top-level keys beside `data`, because the wrapper adds a second schema beside the shared envelope.<br>B) The unified response is the `data` of the shared CLI envelope; read `status` and `results` from `data`.<br>C) They live inside `diagnostics`, which carries the answer payload for every route.<br>D) The unified response is the envelope itself; `data` only mirrors `ok` and `command`. |

### pool-repo-search-03

| Field    | Value |
| -------- | ----- |
| Atom     | `r-7b6f31cc98` |
| Expected | B |
| Evidence | `The caller never chooses, bans, or hand-runs a transport, and never claims the backend is unavailable without the script's transport receipt.` |
| Query    | A caller prefers that the CLI transport stay unused and wants to force the outcome. What does the document require?<br>A) The caller may hand-run the backend CLI once the scripted probe reports no transport.<br>B) The caller never chooses, bans, or hand-runs a transport, and never claims the backend is unavailable without the script's transport receipt.<br>C) The caller may declare the backend unavailable as soon as one transport fails, and document the reason in the answer.<br>D) The caller picks the transport order per run so the index stays warm for later searches. |

### pool-repo-search-04

| Field    | Value |
| -------- | ----- |
| Atom     | `r-b29a450a99` |
| Expected | D |
| Evidence | `A parent-root search, one matching repository, or the first empty result does not establish coverage for the set.` |
| Query    | A request names three repositories. The first search against the first root returns a match. What does the document require next?<br>A) A parent-root search is enough, because a parent search covers every nested repository.<br>B) The first match establishes coverage, so the remaining two roots may be skipped.<br>C) One matching repository clears the set, so the other roots need no reported status.<br>D) Run one wrapper search per repository root and return one status for every root. |

### pool-repo-search-05

| Field    | Value |
| -------- | ----- |
| Atom     | `r-45561a5eed` |
| Expected | C |
| Evidence | ``inspect` request files must live under the operating-system temporary directory.` |
| Query    | Where must an `inspect` request file be written before the wrapper reads it?<br>A) Anywhere under the approved root, so the wrapper can resolve it against that root.<br>B) In the repository's build directory, beside the other generated artifacts.<br>C) Under the operating-system temporary directory.<br>D) Directly in the agents root, beside the wrapper script itself. |

### pool-repo-search-06

| Field    | Value |
| -------- | ----- |
| Atom     | `r-5ed1c78561` |
| Expected | A |
| Evidence | `Treat missing roots as unverified; mark failed or uninspected roots and artifacts unverified.` |
| Query    | One of four expected roots fails its scoped search. How must that root be reported?<br>A) Mark it unverified and keep the evidence-backed status for the other roots.<br>B) Drop it from the answer so the report lists only verified roots.<br>C) Treat it as empty, because an empty result in one root clears another.<br>D) Re-run it against the parent root until it returns something. |

### pool-repo-search-07

| Field    | Value |
| -------- | ----- |
| Atom     | `r-6385934215` |
| Expected | C |
| Evidence | `Do not use `find`, `rg`, `grep`, shell globs, or ad-hoc reads as a caller-side substitute for the wrapper.` |
| Query    | Which caller-side discovery method does the document forbid?<br>A) Calling the wrapper's `read` verb for a bounded line range inside one file.<br>B) Running one wrapper search per approved repository root in a multi-root question.<br>C) Using `find`, `rg`, `grep`, shell globs, or ad-hoc reads as a caller-side substitute for the wrapper.<br>D) Using the snippets and ranges already returned by `search` before asking for more context. |

