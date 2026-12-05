# Training and measurement rules

- Never claim closure from a score or measurement. Deterministic checks, matrix receipts, policy and
  link review, applicable project gates, and owner review decide pass or failure.
- Training never makes a skill worse. Record a baseline before editing; keep an edit only when the
  `train measure` gate returns `accepted`: deterministic checks pass, the frozen query set is
  unchanged, no query that passed at baseline fails, and at least one query newly passes on every
  run. Otherwise restore the baseline snapshot. Never hand-edit the ledger or a snapshot.
- Keep measurement blind. Only fresh child agents given the blind bundle answer router prompts; the
  editing agent never answers them. Revise from train failures only; held-out validation reports
  counts, never query text. Never copy a failed query's keywords into a description.
- Matrices and query sets only grow. A wrong or obsolete query is retired with a written reason,
  never edited or deleted. Prove growth with `ratchet` against the committed version before
  closeout. When the baseline already passes every query, append harder near-miss queries, ratchet,
  and record a new baseline; do not declare the skill optimal.
- Every changed instruction or skill description needs a current receipt from its owner’s `record`
  route; a rejection is not a receipt. Follow retry guidance in
  [train-protocol.md](train-protocol.md).
- Train every document, not only `SKILL.md`. Decide each file from its actual path, in this order.

  **Rule 1, package files.** A Markdown file inside a skill package, at any depth, needs a
  comprehension set. Examples: `skills/demo/README.md`, `skills/demo/references/index.md`
  (`references/index.md`), and `skills/demo/references/setup.md` (`references/setup.md`).

  **Rule 2, root files.** A file directly at the agents root or project root needs a set only when
  its name begins with `AGENTS`, `CLAUDE`, or `GEMINI`. Dotted names such as `GEMINI.md` and
  `CLAUDE.override.md` qualify.

  **Rule 3, every other file.** Every other file needs none, including root `README.md` and
  `package.json`. A root file does not inherit package scope because a review lists it beside a
  package file. A nested file outside a skill package, such as `docs/CLAUDE.local.md`, does not
  qualify under the root rule.

  Needs a set: package Markdown files at any depth, and root files named `AGENTS*`, `CLAUDE*`, or
  `GEMINI*`.

  Needs no set: root `README.md`, root `package.json`, non-Markdown package files, and
  `docs/CLAUDE.local.md`.

  Example: in the agents root, `CLAUDE.override.md` needs a set, but `README.md` and `package.json`
  need none.

  Set locations are defined in [train-protocol.md](train-protocol.md).

  The target reader is a tiny model (about 4B parameters): rewrite until a objective reader answers
  every probe correctly on every run, using short sentences, one rule per sentence, and numbered
  lists for order. A objective reader that fails a probe means the document is unclear, not that the
  reader is bad. Before GREEN, scan the complete candidate snapshot produced by `propose`, not the
  live baseline file or only the changed atom. If the candidate has no saved path, pass all of its
  text to `bun <agents-root>/scripts/prose-cues.ts scan -`. Read each marker with the surrounding
  rule and nearby steps. Revise only where context shows padding, repetition, vagueness, or an
  unsupported claim; keep evidence, quotations, command contracts, scope, exceptions, technical
  precision, uncertainty, register, and useful voice. A hit does not imply authorship or alter the
  score; frozen probes and the owner gate decide acceptance.
