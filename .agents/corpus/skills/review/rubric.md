---
minimumPassRate: 1
requiredCaseFields:
  [id, visibility, scenario, assertions, failureMode, repairBoundary, independentVerifier]
requiredVisibility: [candidate, challenge]
schemaVersion: 1
verifierIds: [source-structure]
---

# Review Evaluation Rubric

The matrix checks the generic review contract: no changes, an isolated child session, a precise
expected-behavior question when requirements are absent, the runtime-selected active root even when
it is the home directory, tracked plus non-ignored untracked changes, complete runtime or read-only
Git/filesystem inventory, directory scope expansion, the distinction between change inventory and
requirements, `git diff` collection including the normal status 1 for a non-empty `--no-index` diff,
language-specific guidance, existing-code reuse, minimum complexity, clear names, neutral
alphabetical ordering, separate review lenses, static inspection, and evidence-backed findings. All
Git operations MUST always be read-only; commands or options that change repository state are
forbidden. Read-only `git status`, `git ls-files`, `git grep`, and `git diff` inspection is allowed.
The matrix also checks that the skill states its project-neutral boundary and contains no hardcoded
source URLs or repository links.

Package neutrality is a hard gate: inspect every package asset, including cases, rubrics, and
trigger queries, for named organizations, products, projects, fixed repository inventories, or
source-specific links. Reject such content even if `SKILL.md` itself remains generic; keep those
constraints in their owning project skill.

Completeness is a hard gate. The child returns a coverage ledger with one row for every changed file
and hunk, every requirement mapped, every relevant quality dimension marked reviewed with the code,
requirement, or standard inspected (or not applicable with a reason), cross-file interactions
covered, and findings linked to changed lines. The parent checks that ledger against the complete
diff, independently reviews every row, and runs a whole-diff omission sweep. Finding count never
ends the review: there is no top-N cap, no early stop, and all supported findings across every
applicable category go into one consolidated report. No progress findings or later addenda are sent.
Completion requires every coverage entry checked and a full omission sweep that adds no new
supported finding; unsupported concerns are excluded.

Candidate and challenge cases share the same frozen matrix. Missing requirements block review until
the user supplies expected behavior or identifies a readable requirements source. The question names
that exact need; it does not ask for a repository root already selected by runtime or confuse a file
list/status excerpt with requirements. With none and the root selected, ask only for the expected
behavior. A user-supplied directory defines scope; do not ask the user to enumerate its children
when read-only inventory can resolve them. There is no code-quality-only fallback. Structural matrix
receipts verify the written protocol; they do not prove a live review completed its ledger or found
every issue, so clean-context forward outputs require separate manual coverage grading where the
runtime supports it.

The matrix also checks the separate retention boundary: preserve durable user-provided corrections
or lessons through `/knowledge-base` when that is the owning scope, verify implementation claims
against current repository evidence, never store raw chat, and keep project-specific knowledge with
its project owner.

## Review surface

The `review` skill owns the mechanism by which a human reviews many items, or any item
needing human senses beyond text, and returns judgements the agent can act on. Its proof is a served
surface whose every displayed string traces back to the artifact that carries it.

## What a passing case must establish

1. **One text, one fact.** The exact payload the generator produced is embedded beside the artifact
   at creation time, and the surface reads it back out of that pair. A payload that cannot be read
   back renders an explicit `STALE` marker. Nothing shown is recomputed from current rules, and
   nothing shown is a plausible guess or a paraphrase.
2. **The full text is always visible.** A row may truncate a collapsed-header preview, but the open
   row shows everything. Ellipses in the middle of a payload, or a description in place of the
   payload, are a failure.
3. **The diff is visible.** Original versus payload render side by side, removals struck, additions
   marked, at word granularity with character-level refinement on adjacent changed pairs.
4. **Same controls per item.** A `correct` flag, a free-text note, and a statement of what the item
   isolates - the single variable it varies.
5. **Verified rows collapse.** A row marked correct collapses and is tinted, so the remaining queue
   stays navigable over dozens of items.
6. **The sensory channel is inline.** An inline player or viewer, not a download link. The channel
   is chosen from the artifact's extension, not from preference.
7. **A local reference copy is verified, not asserted.** A copy served beside the surface is hash-
   and size-compared against its source, and the verification line is printed. A failed comparison
   fails the claim.
8. **State is one inspectable file.** Verdicts live in one JSON file that survives reloads and can
   be read by the agent directly; `/state` returns it and `/save` round-trips into it.
9. **A rule change invalidates every artifact.** Derived artifacts carry the rules of their creation
   moment, so a staleness sweep reports every artifact whose payload predates its generator, and an
   artifact carrying no payload at all is reported the same way. Showing a stale set is a failure.
10. **The pairing and staleness mechanism is shared.**
    `<agents-root>/utils/review/pairing.ts` and
    `<agents-root>/utils/review/staleness.ts` are the shared owners; no skill forks them,
    and both consuming skills name them.

## Boundary

- Three independent text findings need no surface: the single-question tool covers them. Only the
  threshold - more than about three items, or any item needing sight, hearing, or muscle memory -
  opens a surface.
- A human asking the agent to audit their own diff is `review`, not this skill. This skill
  presents what the agent made for a human to act on; its verdict is an input to further agent work.
- Visual styling belongs to `frontend`; this skill owns the contract of the surface, not its
  look.

## Independent verifier

Each case is independently verified by `source-structure`: the assertions check the skill's own
source files - its `SKILL.md` body, its linked reference document, and the named files under the
runtime - for the required text and structure, without re-running the skill. A case that can only be
judged by re-running the whole workflow is not a valid case.
