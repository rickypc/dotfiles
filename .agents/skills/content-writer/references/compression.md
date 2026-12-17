# Compressing durable prose

Use this when prose that is loaded again and again (an instruction file, a policy, a handbook) costs
more tokens than it should. The goal is fewer tokens with the same answers.

## Rules

- Remove duplicate, no-op and speculative wording. Keep the meaning, the order of decisions, every
  number and every named owner.
- Keep code fences, URLs, inline code, links and frontmatter exactly as they are. A token that must
  go needs a removal manifest.
- Do not change the author's voice, translate, summarize or add content. Compression is not a
  rewrite for style; that is ordinary editing.
- Edit Markdown only inside the guard of the `skill-manager` skill: `md-guard begin`, edit,
  `md-guard finalize`. See its guarded-edit reference for the commands and the manifest.
## Proof

A smaller file proves nothing by itself. For a skill document, measure it before and after with
`skill-manager`'s three signals and keep the edit only when it is never worse. For other prose, read
the result against the original and confirm that every rule, number and owner is still present.

## Where it ends

The guard checks preservation, not quality. Hand a failed finalization back to the guard recovery
steps: keep the backup, repair the one file, finalize again.
