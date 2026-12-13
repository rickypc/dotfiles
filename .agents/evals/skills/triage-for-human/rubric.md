---
schemaVersion: 1
minimumPassRate: 1
requiredCaseFields:
  - kind
  - id
  - visibility
  - scenario
  - assertions
  - failureMode
  - repairBoundary
  - independentVerifier
requiredVisibility:
  - candidate
  - challenge
verifierIds:
  - source-structure
---

# Triage For Human Rubric

The `triage-for-human` skill owns the mechanism by which a human reviews many items, or any item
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
    `<agents-root>/utils/review-surface/pairing.ts` and
    `<agents-root>/utils/review-surface/staleness.ts` are the shared owners; no skill forks them,
    and both consuming skills name them.

## Boundary

- Three independent text findings need no surface: the single-question tool covers them. Only the
  threshold - more than about three items, or any item needing sight, hearing, or muscle memory -
  opens a surface.
- A human asking the agent to audit their own diff is `review-changes`, not this skill. This skill
  presents what the agent made for a human to act on; its verdict is an input to further agent work.
- Visual styling belongs to `frontend-design`; this skill owns the contract of the surface, not its
  look.

## Independent verifier

Each case is independently verified by `source-structure`: the assertions check the skill's own
source files - its `SKILL.md` body, its linked reference document, and the named files under the
runtime - for the required text and structure, without re-running the skill. A case that can only be
judged by re-running the whole workflow is not a valid case.
