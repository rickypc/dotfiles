# Atom maps, audit, and batch scoring

## 12. Atom maps, audit, and batch scoring

An atom is one rule sentence of an instruction document. Its id is a hash of its text, so it does
not depend on where the sentence sits. `placements` lists every heading path where that text
appears: a rule written twice is one atom with two placements.

- Each document has one map, `corpus/atoms/<key>.md` for the root document and
  `corpus/skills/<skill>/atoms/<key>.md` for a skill document. `<key>` is the file name of the
  document's comprehension set. Both manifests list every map in `artifacts.atoms`, and the `atoms`
  lane in `requiredLanes` makes that list required. The three frozen skills have no maps.
- A map is derived from probe evidence. The `evidence` text of every active probe must appear in the
  document; the sentences it covers become atoms linked to that probe. A retired probe is skipped.
  Never edit a map by hand.
- After you edit a document or a probe's `evidence`, run
  `/loom skill atoms <agents-root> <owner-id>` to preview, then run it again with `--write`. It
  keeps each atom's recorded state by atom id: `tags`, `precedence`, `behavioral`, `helpful`,
  `harmful`, and sensitivity. It also rewrites the manifest lists. For a skill it refreshes the
  `sources` hashes and the rubric fingerprint in the skill manifest, which `validate-skills` rejects
  when stale. An atom whose text left the document becomes `retired`. Record that in the owner's
  `retirements.json` as a row whose `caseId` is `atom:<id>`. A probe whose evidence no longer
  matches appears under `unresolvedProbes`: correct its `evidence`, or retire the probe (§11).
- A new `skills/<skill>/references/<name>.md` needs its comprehension set first. Draft it with
  `/loom skill comprehension <agents-root> <doc-path>`, which is deterministic and refuses to
  overwrite an existing set. Then `/loom skill register <agents-root> <path> --write` adds its
  manifest entries, and `/loom skill balance <agents-root> --write` spreads answer letters so no
  letter holds more than half of a split. Both preview without `--write`.
- `/loom skill audit <agents-root> [owner-id]` never writes. For each owner it lists map errors,
  including a comprehension set with no map, and these findings:

  | Finding                 | Meaning                                                             |
  | ----------------------- | ------------------------------------------------------------------- |
  | `orphan-atom`           | No active probe covers the atom.                                    |
  | `orphan-probe`          | No active atom links the probe.                                     |
  | `anchor-drift`          | The recorded placements differ from the document.                   |
  | `unrecorded-retirement` | A retired atom has no `atom:<id>` row.                              |
  | `size-budget`           | The document is over `maxDocumentChars`.                            |
  | `near-duplicate`        | Two atoms share most 3-word shingles (`duplicateSimilarity`).       |
  | `duplicate-text`        | Identical text of 30 or more characters sits in several placements. |

  `near-duplicate` and `duplicate-text` are reports for the owner to review, not failures. The
  limits are in the root manifest `policy.atomChecks`. The audit also counts each active probe as
  `calibrated`, `uncalibrated`, or `unmeasured`; a probe is `unmeasured` until a calibration run
  records mutant results for it in the map's `sensitivity` list.
- `instruction-gate record --dry-run --candidates <request> [<output>]` scores candidate document
  texts against a document's comprehension set without recording anything. The request holds 1 to 3
  candidates per document; the result gives each candidate's measurement, per-probe pass vector, and
  failure diagnoses. It uses the reader and the scoring code of `record`, so a candidate equal to
  the current file scores like its receipt. It writes no receipt, ledger, or snapshot.
- A candidate may carry `intents`: one question per delta that the edit must change, each with `id`,
  `op`, `prompt`, `options` (2 to 6), and `expected` (the option letter). The result reports each as
  `before`, `after`, and `proven`. An `add` or `modify` is proven when the reader misses it on the
  current text and gets it on the candidate; a `retire` is the reverse; a `move` must be answered
  correctly on both. An unproven intent means the reader cannot see the edit. Intent probes are
  scored in the same run and are never added to the document's held-out set.
- `instruction-gate calibrate <owner-id>... [--write]` measures how sensitive each probe is to the
  rule it tests. For each document of the owner it takes up to 8 atoms in hash order of their id and
  builds mutants of the document: the atom's sentence deleted, negated (`must`, `should`, `never`,
  `always`, `do not` swapped for their opposites), or, for a numbered step, swapped with the next
  step. It asks only the mutated atom's probes on each mutant, and a probe is flipped when its
  answer differs from its answer on the unmutated text. A fresh model answers each mutant, as in
  `record --dry-run --candidates`. With `--write` the counts go into the map's `sensitivity` list,
  replacing the entry of every probe it measured. A probe that never flipped is `uncalibrated`: no
  rule change reaches it, so its pass or fail carries no signal. The report lists those probes for
  the owner. Never weaken or remove a probe because of this; retire it by §11 only after the owner
  agrees.
- `audit` also lists each probe that never flipped under `uncalibrated`, with the document and the
  number of mutants tried. Review that list with the owner before relying on the core.
- `instruction-gate record` applies an acceptance policy to a global document that has an atom map.
  The core is the set of probes whose `sensitivity` shows at least one flip. Losing a core train
  probe always rejects. Losing any other train probe is a swap: it needs `--allow-swap <reason>`,
  the reason is stored in the receipt as decision `swap`, and the edit must gain at least as many
  probes as it loses, counting a held-out gain. Held-out validation may never lose a pass, because
  the per-probe held-out results stay hidden from the editor. A document without an atom map keeps
  the plain per-probe rule, and so does the routing record.
- Each `record` also runs one seeded counterfactual check: it mutates the fact values of the active
  probes in the git HEAD text and in the candidate text, so the answers cannot come from prior
  knowledge, and rejects the edit when a probe the HEAD text answered correctly now fails. The seed
  is stored in the receipt. There is no look limit and no pool rotation.
