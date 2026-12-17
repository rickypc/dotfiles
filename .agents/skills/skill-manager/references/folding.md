# Folding, merging and renaming skills

One name for one thing, everywhere. When a skill is folded into another, merged or renamed, the new
name appears the same way in the skill folder, the scripts, the utils, the tests, the corpus, the
documents that mention it and the private knowledge base.

## Checklist

1. Pick the new name and the owner of every moved rule. Move the old text unchanged into a reference
   of the owner; shorten only the owner's `SKILL.md`.
2. Rename scripts, utils folders and tests to the new name together, then fix every import.
3. Merge the corpus: trigger queries (drop duplicates). A query that is a negative for one skill and
   a positive for the other becomes a positive in the merged set, comprehension sets (move each
   probe to the document that now holds its evidence; retire a probe whose evidence is gone),
   structural cases and the baseline. The baseline is the sum of the old passed and total counts
   when every query and probe carries over, otherwise the owner's own baseline is the floor.
4. Rewrite the description so the merged skill still routes both old families; measure it and
   compare with the combined baseline.
5. Update every document that names the old skill: `AGENTS.md`, the routing catalog, other skills,
   references and the knowledge base (through its own commands, with `update-existing` or
   `link-related`).
6. Move the old skill folder and corpus folder to the trash with manifest rows. Nothing is deleted.
7. Run `bun scripts/validate/skills.ts`, the size check and the final gate.
