# The review surface

Read this when a human must judge many agent-made items, or any item that needs sight or hearing.
The skill produces a web page and captures each verdict as input to further agent work.

## Commands and workflow

```text
bun <agents-root>/scripts/review/index.ts serve <session-id> [manifest.json]                            # serve the review surface for one session
bun <agents-root>/scripts/review/index.ts serve <session-id> [manifest.json] --state <path> --port <n>  # with an explicit state file and port
bun <agents-root>/scripts/review/index.ts stop <session-id>                                             # stop it when the human says done
bun <agents-root>/scripts/review/index.ts pair <artifact> <payload-file>                                # write the payload beside the artifact
bun <agents-root>/scripts/review/index.ts payload <artifact>                                            # read the payload back out of the artifact
bun <agents-root>/scripts/review/index.ts stale <generator> <dir>                                       # list artifacts older than their generator
bun <agents-root>/scripts/review/index.ts verify-reference <copy> <src>                                 # hash-compare a local copy against its source
```

The item manifest is JSON: `groups` (an experiment group, then the group under review), and per item
a name, the artifact path, the payload shown beside it, what the item isolates, and optional stats.
An item that carries more than one artifact declares `variants` - one artifact per named variant -
so an A/B pair renders as two columns of one row with one verdict, not two rows and not one route
per file. The surface renders two groups, a `correct` flag, a free-text note, the diff, and the
stats line per row, and exposes `/save` and `/state`; state persists to one JSON file.

Workflow in prose, owned by this skill:

1. **Threshold check.** Would the single-question tool work? If no, build a surface.
2. **Two groups.** Experiments and clarifications on top, the full list below. When the human's
   verdict lands on an experiment row, remove the experiment group from the manifest - its rendered
   artifacts stay on disk, nothing is deleted - record the verdict, and rebuild the full list under
   the decided configuration. The surface converges instead of accumulating: the experiment group is
   a mechanism for reaching a decision, not a permanent menu of options.
3. **Design the statistics for the artifact type** so they aid navigation: name what "cheap" and
   "anomalous" mean for that artifact (generation seconds, output size, chunk count, and a header
   total turn "why is this item different?" from a mystery into a measurement).
4. **Decode, do not transcribe.** A note is where root causes come from. Decode it, audit the true
   scope, write one general rule, then verify against the human's own annotation.
5. **When a result contradicts the human's stated hypothesis**, show the measurement, keep the
   human's preference, and let the verdict be theirs.
6. **Hand a sensory artifact over so the human can reproduce it locally**: the exact command, the
   pinned inputs, and the artifact path.
7. **Hand over, then close.** Handing the URL to the human includes saying that the surface stays up
   until the human says `done`. On `done`, the serving agent runs `stop <session-id>`, confirms the
   release, and records the state file. No surface is ever left running without a pending human: a
   review server nobody will close is a zombie, and only the human's `done` closes it.

## Rules

- **One text, one fact.** The exact payload is embedded in the artifact itself at creation time and
  the surface reads it back out of the artifact. Anything displayed alongside an artifact comes from
  that artifact; nothing displayed is recomputed from current rules. A missing payload renders an
  explicit `STALE` marker, never a guess and never silence.
- **A rule change invalidates every artifact.** Derived artifacts carry the rules of their creation
  moment. Rebuild all of them before showing any, or the reviewer is misled. This is a hard rule.
- **Show the full text, always.** A row printed with an ellipsis in the middle, or a paraphrased
  description instead of the actual payload, cannot be compared by ear or by eye. Only a
  collapsed-header preview may be truncated; the open row shows everything.
- **Make the diff visible.** Render original versus payload side by side, removals struck in red,
  additions in green, at word granularity with character-level refinement on adjacent changed pairs.
  The human cannot remember a long original; the diff is what makes review fast.
- **Same controls per item.** A `correct` flag, a free-text note, and an explicit statement of what
  the item isolates - the single variable it varies.
- **One item, one verdict.** When an item carries several artifacts (an A/B pair, a take and a
  retake), they are variant columns of one row with one `correct` flag, never one row per variant
  and never one custom route per file.
- **Verified rows collapse.** Checking `correct` collapses the row and tints it, so the remaining
  queue stays navigable over dozens of items.
- **Experiments converge; they do not accumulate.** An experiment group exists to reach one
  decision. When the verdict lands, the group is emptied from the manifest and its answer is applied
  to the full list below. Leaving rendered variants on the surface after the decision turns a review
  queue into a growing museum - the variants stay on disk for re-listening, never on the page.
- **Publish cost and statistics.** Per-item generation time, output size, chunk count, and a header
  total; they tell the human where the expensive and anomalous items are.
- **Serve the sensory channel directly.** An inline player or inline viewer beats a download link
  every time; the human must audition or look without leaving the page.
- **A local reference copy is verified, not asserted.** When the human compares against an external
  artifact, serve a verified-identical local copy beside the surface, and prove identity with hashes
  and sizes before relying on it.
- **State is one inspectable file.** The human's flags and notes live in one JSON file on disk so
  they survive reloads and can be read by the agent directly.
- **The human's `done` stops the server.** When the agent hands over a surface URL it states that
  the surface stays up until the human says `done`; on `done` it stops the session and confirms the
  release. A surface with no pending human is a zombie; the idle timeout is a backstop, not the
  contract.
- **Anti-patterns, never shipped:** truncated payloads, text recomputed from current rules, silent
  staleness, download links standing in for the sensory channel, and one route or one row per
  variant of the same item.
- **Pick the channel from the artifact, not from fashion.** A web server, file-per-item plus a
  manifest, or a terminal UI all work; a small local HTTP server is the cheapest way to deliver text
  plus audio or image plus interaction plus persistence.
- **Share the pairing and staleness mechanism.** `<agents-root>/utils/review/pairing.ts` and
  `<agents-root>/utils/review/staleness.ts` are the shared owners of payload pairing and the
  staleness sweep; no skill forks them.

## Input and context

- **Required:** An item manifest naming each item's artifact path and the payload shown beside it,
  the group each item belongs to, and what each item isolates. Without a payload per item there is
  no surface.
- **Optional:** A state file path (default: beside the manifest), a port, an experiment group, a
  stats source per item, a reference copy to serve beside the surface, and `variants` for an item
  that carries more than one artifact (an A/B pair, a take and a retake, a before and an after).
- **Context:** The generator that produced the artifacts (needed for the staleness sweep and to know
  which rule change invalidates the set), the rules in force at creation time, and any external
  reference the human compares against.
- **Unknowns:** An item whose payload cannot be read back is reported `STALE` and blocks the
  surface; an artifact whose generator is unknown cannot be swept and is named as unverified. Never
  substitute a plausible payload, and never show a row whose text was recomputed.

## Ordered chain

```text
request -> threshold check -> build item manifest (payload per item, embedded in artifact)
        -> stale sweep (rebuild before showing) -> serve surface (two groups, controls, diff, stats)
        -> human flags and notes -> state file -> decode notes -> audit scope -> one rule -> verify
```

1. **Intake:** parse the manifest, confirm a payload per item and per variant, and identify the
   generator.
2. **Normal path:** pair payloads into the artifacts, sweep for staleness, rebuild what is stale,
   then serve the surface and wait for the human.
3. **Branching:** a stale artifact blocks its row with a `STALE` marker; a rule change rebuilds the
   whole set; a missing reference copy is reported, not asserted.
4. **Verification:** every displayed string traces to the artifact that carries it; the reference
   copy's hash matches its source; the state file round-trips through `/state`.
5. **Stop or hand off:** notes become rules through this skill's owner; implementation goes to the
   owning skill; durable lessons go to the knowledge base owner.

## Output

- **Success:** a served surface URL, the state file path with one verdict per item, the stale-sweep
  receipt, the stop receipt after the human's `done`, and the decoded root causes with their scope
  audit.
- **Proof:** the server was exercised once against a payload set of a different artifact type than
  the one that motivated it, `/state` returns the persisted verdicts, and the pairing round-trip is
  byte-identical.
- **Failure:** a row that cannot read its payload back renders `STALE` and the surface refuses to
  present the set until the artifacts are rebuilt; a failed hash comparison fails the reference
  claim.
- **Completion:** the configured project gate passes; surface state is captured to the ledger the
  session owns.
