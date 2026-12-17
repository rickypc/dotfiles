# Task log contract

The full rules, inputs, chain, proof and worked examples of the session ledger, kept in one place
for lookup. `SKILL.md` carries the short form.

## 3. Immutable Operational Rules

- **Resume header first.** Every ledger opens with `# SESSION RESUME - read this first` and exactly
  five sections, in this order: where everything lives, the recovery recipe, the contracts that must
  never break, the closed questions, the open questions. A ledger without the header is not a
  ledger; create the scaffold with `init` rather than inventing one.
- **Volatile versus purge-safe.** Audio, renders, downloads, and other regenerable artifacts live
  under `os.tmpdir()`. The ledger, the scripts, and the handoff prompts live under
  `<agents-root>/plans/<workspace-slug>/<task-slug>/`. The ledger records both, and records which is
  which, because a purged `tmpdir` must be recoverable from the durable copy. Never record a
  volatile path as if it were durable.
- **Recovery is a first-class artifact.** The ledger carries a recovery recipe: the exact re-clone
  commands, the pinned revision hashes, which scripts to copy back, what to re-link. Run the recipe
  once, then record the verified form. An unverified recipe is a guess and must be labelled one.
- **One text, one fact.** The worst failure this pattern exists to prevent: a review page derived
  its displayed text from the current rule set while playing audio rendered under earlier rules, so
  the owner reviewed a snapshot that no longer existed. Anything that can be derived must instead be
  recorded at creation time and read back. Use `pair`; never recompute.
- **A rule change invalidates every artifact.** Derived artifacts carry the assumptions of the
  moment they were built. Changing a generator means rebuilding every artifact before presenting
  anything or sweeping with `stale` and reporting the stale set. Presenting a stale artifact to a
  reviewer is a lie with a name: `stale-review`.
- **No option-bearing function reaches `map`.** `chunks.map(plainText)` passed the chunk index as
  the second argument, so chunk 0 silently skipped a rule. Pass an options object and convert one
  unit per call. This failure is invisible in review and produces output that looks correct.
- **Nothing is ever deleted.** Superseded generations move into `_stale-<label>/` through `archive`;
  deletion is prohibited everywhere in this runtime. An archive entry keeps every earlier state
  re-examinable.
- **Distill to root cause, not transcription.** A note such as "wimalek (soft k, but wrong e)"
  becomes "the model appends a release to a word-final consonant+e", and an audit measured the true
  scope (386 tokens across 153 words) before the rule was written. The pattern is decode, audit
  scope, write one rule, verify against the owner's own annotation.
- **Measure before applying, including when the human's hypothesis is wrong.** State the hypothesis,
  propose the measurement, run it, and report the result even when it contradicts the human. A
  proposed period-to-comma change was measured to _lengthen_ a pause (1473 ms against 1160 ms); the
  real cause was a trim pad plus a model-onset silence.
- **Owner annotations are regression fixtures.** Record the owner's verified examples verbatim in
  the ledger so later changes are checked against the owner's own words instead of re-derived.
- **Closed questions stay closed.** A disproven hypothesis with evidence belongs in the closed
  section with its disproof, so a fresh session does not re-litigate it and burn the owner's time.
- **Tangents are handed off, never absorbed silently.** A tangent is legitimate work that must not
  consume the current session's context. Hand off one self-contained prompt built by `handoff`;
  richer is safer than shorter, because the receiving session owns none of this conversation.
- **A completed plan distills the ledger, then retires it.** When the plan that owns the in-flight
  work completes, the ledger's distilled lessons move into the private knowledge base first. Only
  after every knowledge-base receipt succeeds do `aidx-step.ts retire <plan-path>` move the ledger
  folder to the trash root together with the plan, its sidecars and the runtime temp folders, one
  receipt per path. A ledger with no owning plan retires with `knowledge-base move` and a reason. A
  ledger that never distills never retires.

## 4. Input & Context Schema

- **Required:** One `task-slug` matching the ledger to create or open, and for each verb its
  operands: an artifact and its payload for `pair`, a generator path and an artifact directory for
  `stale`, one source path for `archive`, a ledger and an output path for `handoff`.
- **Optional:** `--agents-root <path>` to resolve a non-default runtime, `--write` to apply an
  `archive` move that was only previewed, `--check` to turn a `stale` report into an exit code, and
  an explicit ledger path for `verify`.
- **Context:** The active ledger with its resume header; the runtime's protected-file boundaries;
  the current rule set and the generator revision that produced each artifact; the owner's verified
  annotations; the plans root that holds the purge-safe copy.
- **Unknowns:** A missing ledger is a stop, not a guess - resolve the slug, do not invent a path. An
  unverified recovery recipe is recorded as unverified. A volatile path that no longer exists is
  reported as purge-lost and recovered from the durable copy; if no durable copy exists, the work it
  carried is unverified and must be re-derived. A missing generator for a `stale` query is a stop.

## 5. Ordered Execution Chain

```text
request -> resolve ledger root and slug -> open or scaffold ledger
        -> record findings as they are learned (one text, one fact)
        -> verify before trusting -> sweep staleness before presenting
        -> distill, close questions, hand off tangents
```

1. **Intake:** Resolve `<agents-root>` and the plans root, derive the ledger path from the workspace
   slug and the task slug, and open the ledger if it exists. When no ledger exists and the trigger
   conditions hold, scaffold one with `init` and fill the resume header before any further work.
   Nothing else is written to disk yet.
2. **Record:** Append each finding, measurement, decision, and question to the ledger as it is
   learned, each with its evidence and its date. Pair every derived artifact with its payload at
   creation time through `pair`. Register the owner's verified annotations verbatim. This step owns
   the ledger content; the utilities only own the ledger's mechanical integrity.
3. **Verify:** Run `verify` before trusting the ledger. It walks every path the ledger references,
   reports which exist and which do not, and prints the recovery recipe so the recipe is proven
   runnable rather than assumed. Before presenting any artifact to a reviewer, run `stale` against
   its generator; a stale set means rebuild before presenting.
4. **Distill:** Decode each raw note into one general rule, audit the rule's scope before writing
   it, and move disproven hypotheses into the closed section with their disproof. Supersede earlier
   generations with `archive`; never delete.
5. **Stop or hand off:** A tangent leaves this session as one self-contained prompt assembled by
   `handoff` and written into the purge-safe ledger folder. A ledger whose trigger no longer holds
   closes by distilling its residue to `/knowledge-base` and recording the ledger path - the
   session-scoped ledger itself is never promoted into a durable record.

## 6. Output & Completion Contract

- **Success:** A purge-safe ledger whose resume header a fresh session can act on, a recovery recipe
  that has been run at least once, every derived artifact paired with its payload, a staleness sweep
  that reports no stale artifact before any presentation, an archive that holds every superseded
  generation, and one handoff prompt per tangent.
- **Proof:** `bun <agents-root>/scripts/plans/task-log.ts verify` walks the ledger and exits zero;
  `stale --check` exits zero against the generator set that will be presented; `archive` lists every
  moved generation. The receipt is the ledger plus those command results, not a claim.
- **Failure:** Name the missing slot, the stale artifact, or the unverified recipe. Recover from the
  durable copy for purge-lost volatile state, and stop at the boundary when no durable copy exists.
  Do not close on intention, partial evidence, or an unexecuted recipe.

## 7. Evaluation Anchors

- **Canonical example:** A 60-turn audio-engineering session died repeatedly and lost nothing,
  because one purge-safe ledger opened with the resume header, recorded both its volatile renders
  and its durable scripts, and carried a recovery recipe that had been run once. A fresh session
  resumed mid-review with nothing re-derived.
- **Boundary example:** A review page derived its text from the current rule set while playing audio
  rendered under earlier rules, so the owner reviewed a snapshot that no longer existed. The fix was
  structural - payload embedded in the artifact and read back - not a promise to be careful. A
  ledger that omits the resume header fails the same way.
- **Challenge:** A stale artifact is presented and _looks_ correct, because the failure is a missing
  pairing rather than a visible defect. The guard is the sweep: `stale` against the generator before
  any presentation, and the challenge case is the session that skips it because the output looked
  right.
- **Independent verifier:** `verify` walks referenced paths, `stale --check` recomputes payload age
  against generator mtime, `archive` lists moved generations, and the frozen matrix in
  `corpus/skills/aidp/` verifies this contract. Read [task-log-lessons.md](task-log-lessons.md) for
  the eleven producing-session lessons this contract is built from.
