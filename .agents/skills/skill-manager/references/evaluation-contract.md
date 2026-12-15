# Review scope and evaluation contract

### Review scope, prose, and link integrity

For no-edit Markdown passes in the review set, use `/md-compress guard <absolute-markdown-path>`
before reading and require its `guarded` receipt. Review the target, linked prose, static roots, and
adapter. Read `.agents/.gitignore` first; exclude ignored paths. Include `<project>/AGENTS.md`,
`<coding-assistant>/AGENTS.md`, and `~/.agents/AGENTS.md` when applicable. Verify each child extends
its parent. Every local link must exist in approved scope, identify its owner, and be current;
reject stale, duplicate, or unrelated-router links. Follow the Markdown transaction in Immutable
Operational Rules; guards prove token preservation, not authority or meaning. Deterministic checks
validate JSONL matrices, manifests, and code. Keep concrete project/assistant paths in local policy.

The policy owner remains authoritative for content. A project or assistant path may narrow its own
scope or strengthen its parent, rather than replacing it. Follow explicit runtime precedence when
both a base file and an override exist.

### Evaluation contract

Each `<agents-root>/corpus/skills/<skill>/rubric.md` defines machine-readable `schemaVersion`,
`requiredCaseFields`, `requiredVisibility`, `minimumPassRate`, and fixed `verifierIds`. Reject
missing or unknown verifier ids. Run declared verifiers only through the in-process fixed registry;
arbitrary shell commands and descriptive verifier prose are not executable evidence. Candidate and
challenge receipts must show that independent verifiers actually ran.

Use the frozen `<agents-root>/corpus/skills/<skill>/cases.jsonl` and, when applicable,
`<agents-root>/corpus/skills/<skill>/trigger-queries.json`. Record the matrix fingerprint before RED
and keep it unchanged through candidate and challenge; record source fingerprints for every phase.
**RED** runs without the candidate and preserves exact failures and rationalizations. **GREEN**
applies the smallest repair to the same matrix. **REFACTOR** identifies new rationalizations, adds
targeted counters, and reruns candidate and challenge checks until stable. Choose the guidance form
from baseline evidence: a bright-line rule, counter, and red flag for pressure failures; a positive
recipe or structural contract for wrong shape; and a predicate/action/boundary for conditional
behavior.

For discipline evaluations, use a no-guidance control, at least three combined pressures, 5+
independent samples where supported, manual review of flagged outputs, captured rationalizations,
and variance as a signal. Remove always-pass or always-fail assertions, inspect outliers, and retain
the evidence; scores or measurements do not close a review.

Description evaluations use the fixed train/validation split in
`<agents-root>/corpus/skills/<skill>/trigger-queries.json`. Each split needs balanced
`should-trigger` and `should-not-trigger` queries: at least two of each, and no polarity below a
third. `validate` enforces this. Example splits: 3 should-trigger and 6 should-not-trigger passes; 1
and 5 fails, because it has only one should-trigger query; 6 and 1 fails; 2 and 8 fails, because 2
of 10 is below a third.

Run every query repeatedly: five runs by default, three at minimum. Observe trigger rates from the
actual registered agent where available, otherwise from the blind child agents below. A query passes
only when every run agrees with its label:

- A should-trigger query passes when the skill loads in all runs (5 of 5). It fails at 4 of 5.
- A near-miss query passes when the skill loads in no run (0 of 5). It fails at 1 of 5.
- A mixed result is an unstable query to fix, never a pass.

Use held-out validation to choose attempts; do not overfit failed-query keywords.

Scripts used by the workflow must be non-interactive, expose `--help`, and emit structured output.
Errors should say what failed, what was expected, and what the agent should try next.

### In-session training loop

Use each train failure for one guarded edit; prefer the description, changing the body only for
routing. An edit over the cap fails before any write. `--max-body-lines <n>` defaults to 40;
`--max-description-change <percent>` defaults to 25 of the baseline description characters.
`train measure --measure-only` takes `<skill-path> <responses>`; `train measure --attempt` with
`<n>` (`train measure --attempt <n>`) takes `<skill-path> <responses> --attempt <n>`; contract mode
takes `<skill-path> --track contract [--measure-only\|--attempt <n>]`; `train select` accepts
`<skill-path> [--track contract]` reports `decision`, `liveState` (`baseline`, `winner`, `measured`,
`unrecorded`), `nextAction`, and `doNotRetry`. Status uses `train measure --status` with
`<skill-path> <responses> --status <applied\|post-change\|rollback>`; `ratchet` uses
`<previous> <next>`. No responses file is needed for `train measure --track contract`. Document
replies use an `answer` field with one option letter; `clear` means every query passes on every run.
A blocked attempt stores a `rejected` record; its status is `blocked`. Challenge results are counts
only. Never claim completion from a training run without an `accepted` or restored ledger entry;
include the `train select` receipt.
