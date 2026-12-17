# Lessons from the producing session

The contract in [SKILL.md](../SKILL.md) is not hypothetical. Every rule in it cost real time in a
60-turn audio-engineering session that produced a custom pronunciation rule set for a text-to-speech
model. This reference is that session's worked example: eleven lessons, each with the failure it
prevented, the deterministic guard it maps to, and the verb that enforces it.

The session's own ledger lives at `<agents-root>/plans/<workspace-slug>/<task-slug>/FINDINGS.md` and
is the reference shape to copy, not content to duplicate. It runs about 500 lines: a resume header,
a 10-rule specification table, three owner-verified regression annotations, and about 19 numbered
findings sections.

## 1. The anchor file

Everything survived because one purge-safe Markdown file held every finding, measurement, decision,
and open question. It opened with a `# SESSION RESUME - read this first` block covering where
everything lives, the recovery recipe, the contracts that must never break, the closed questions,
and the open ones. A fresh session read it and resumed mid-review with nothing re-derived.

Guard: the resume header is mandatory, and `init` scaffolds it rather than leaving it to memory.

## 2. Volatile versus durable locations

Audio and derived artifacts live under `os.tmpdir()`. The ledger and the scripts live in a
purge-safe folder, `<agents-root>/plans/<workspace-slug>/<task-slug>/`. The ledger records both, and
records which is which, because a purged `tmpdir` must be recoverable from the durable copy.

Guard: the resume header's "where everything lives" section labels every path volatile or
purge-safe, and `verify` reports which referenced paths still exist.

## 3. Recovery is a first-class artifact

The ledger carried the exact commands to re-clone, the pinned revision hashes, which scripts to copy
back, and what to re-link. The recipe was run once before it was recorded. An unverified recipe is a
guess.

Guard: `verify` prints the recipe it read from the ledger, and labels it verified only when the
session has executed it.

## 4. One text, one fact

The single worst failure of the session: the review page derived its displayed text from the current
rule set while playing audio rendered under earlier rules. The owner was reviewing a snapshot that
no longer existed. The fix that closed it was structural rather than disciplinary - the payload is
embedded in the artifact itself (the exact fed string in each audio file's metadata comment), and
the display reads it out of the artifact instead of recomputing.

Guard: `pair` writes the payload beside the artifact at creation time, and the reader path reads it
back.

## 5. A rule change invalidates every artifact

Derived artifacts carry the assumptions of the moment they were built. Changing the generator means
rebuilding every artifact before presenting anything, or the reviewer is lied to. The failure mode
has a name: `stale-review`.

Guard: `stale` compares each artifact's payload age against its generator's last change and reports
every artifact that predates it. `--check` turns the report into an exit code, which is what a
pre-presentation gate consumes.

## 6. Silent default leakage - a JavaScript footgun

`chunks.map(plainText)` passed the chunk index as `plainText`'s second argument, so chunk 0 silently
skipped a rule. The lesson: never pass an option-bearing function to `map`; pass an options object
and convert one unit per call. This is invisible in review and it produced output that looked
correct.

Guard: a rule in `## 3` of SKILL.md, not a script - the failure is a class of call site, and the
contract is reviewed rather than executed.

## 7. Nothing is ever deleted

Superseded builds were archived into `_stale-*` subdirectories - 664 files across 8 generations -
rather than removed, so any earlier state could be re-examined. This aligns with the runtime's
global trash rule.

Guard: `archive` moves a superseded generation into its `_stale-<label>/` archive with a
collision-safe destination, and never removes the source.

## 8. Distillation means root cause, not transcription

A note reading "wimalek (soft k, but wrong e)" was decoded into
"the model appends a release to a word-final consonant+e" - one general rule replacing per-phrase
patches. An audit then measured the true scope, 386 tokens across 153 words, before the rule was
written. The pattern is decode, audit scope, write one rule, verify against the owner's own
annotation.

Guard: prose. The ledger's distillation section records the decoded rule, the measured scope, and
the annotation it was verified against.

## 9. Measure before applying, including when the human is wrong

The owner proposed replacing a period with a comma to shorten a pause. Measurement showed the comma
makes the boundary _longer_ - 1473 ms against 1160 ms - and the real cause was a 0.4-0.6 s trim pad
plus a roughly 500 ms model-onset silence. The skill requires stating the hypothesis, proposing the
measurement, running it, and reporting the result even when it contradicts the human.

Guard: prose. The ledger records hypothesis, measurement, result, and the resulting code change as
four separate entries.

## 10. The human's verified annotations are regression fixtures

Three phrases were annotated with the exact desired output. Those strings are the regression tests
for the rule set, recorded verbatim so future changes are checked against the owner's own words
rather than re-derived.

Guard: the resume header's "closed questions" and regression-fixture slots hold the annotations
verbatim, and `verify` walks them like any other referenced path.

## 11. Closed questions must be recorded as closed

Six hypotheses were disproven with evidence: different model files, container and codec, pace,
chunking necessity, raw text, and piper's list as-is. Without a "do not re-litigate" section, a
fresh session re-opens them and burns the human's time.

Guard: the resume header carries a closed section, and the open section is the only place a question
may be re-raised.

## The tangent handoff that produced this skill

The owner's closing instruction was to prepare two self-contained prompts, one per task, so each
could be carried into its own session. That pattern belongs to the skill:

- A tangent is legitimate work, but it must not consume the current session's context.
- Hand it off as one self-contained prompt containing the goal, why it exists with the concrete
  lessons that justify it, the exact placement decision and its rationale, which existing skills it
  must interact with, what must be deterministic versus prose, and what "done" means.
- Richer is safer than shorter. The receiving session has none of this conversation, and every
  lesson above exists because it was expensive.
- The prompt names the skills to use for the work itself, so the receiving session does not
  re-derive the routing.
- The handoff prompt is written to the purge-safe ledger folder so it survives the session too.

Guard: `handoff` assembles the prompt from the ledger's distilled lessons, so a handoff cannot lose
its content by omission.
