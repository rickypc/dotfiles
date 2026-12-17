# Editorial pass, render safety and finish checks

Read this before returning any edited prose.

- **Run a full-draft editorial pass.** Check openings and endings, inflated importance, stock
  metaphors, vague attributions, unsupported benefits, padded lists, repeated framing, empty
  contrasts, and process narration. Treat these as cues; edit only where wording adds no sourced
  fact, necessary connection, uncertainty, technical meaning, register, or author voice. Scan the
  complete draft with `bun <agents-root>/scripts/content-writer/prose-cues.ts scan <draft-path>` or
  pass draft text on stdin with `scan -`. The read-only scanner uses a fixed, versioned local list.
  Review each hit in context; do not optimize for zero hits or treat the report as an authorship or
  fact-checking result.
- **Keep MDX/Markdown output render-safe**. Wrap code-like, formula-like, or otherwise
  renderer-sensitive tokens in inline code so MDX renders them literally, and keep every quotation
  block byte-identical. Wrap prose to 100 characters as a band, not a ceiling: refill prose a file
  already wraps at 80 or narrower. Split prose around a link, never through it: the words before a
  break stay on the line they already occupy, the words after a break open a properly indented
  continuation line, and the link atom itself is never split (not inside its text, and not between
  its text and its target), so it stays byte-identical even when the line that holds it runs past
  100 columns. Never split an inline code span, an MDX `{...}` expression, or a JSX tag with its
  attributes; never begin a wrapped continuation line with an ordered-list marker, `>`, `#`, `[`,
  `{`, or a tag; keep footnote and citation continuation lines indent-aligned under their label; and
  when an inline JSX element starts a continuation line, keep the preceding space with `&nbsp;`.
- **Finish every content edit with the owned checks.** Run
  `bun <agents-root>/scripts/content-writer/finish.ts finish <path>...`: it measures every edited
  path through the engine's notice and guard lanes - the prose cues and hidden characters the notice
  lane reports, and the reflow invariants and line budget the guard lane enforces - then prints its
  exit code, the measured counts, and each residual class with the reason it is irreducibly exempt.
  A draft whose closeout checks did not run is not `ready`. Surface uncertainty, do not fill gaps
  from memory, and ask one focused question when audience, language, refresh state, or evidence
  standard changes the result.

### Finish the edit

Before the result is returned, run
`bun <agents-root>/scripts/content-writer/finish.ts finish <path>...` over every edited path. It
measures the notice lane (prose cues, hidden characters) and the guard lane (reflow invariants, line
budget) over each path, then reports the exit code, the measured counts, and each residual class
with the reason it is irreducibly exempt. A repository owner-frozen against band refill keeps its
corpus byte-identical, so the finish step never passes the band refill flag.
