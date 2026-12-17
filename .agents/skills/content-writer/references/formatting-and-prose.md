# Line length, mechanical rewrites, and durable prose review

### Line length

Wrap Markdown and MDX prose at 100 characters or fewer. TypeScript and JSON already use the shared
Biome `lineWidth` of 100, so no separate rule is needed there. Tables, fenced code blocks, YAML
frontmatter, headings, `import`/`export` lines, recitation and verse blockquotes, single unbreakable
tokens (a long URL or code span), and `<em>Source: ...</em>` citation lines are exempt because
wrapping them would break their meaning or the rendered structure. Any other line over 100
characters, such as a sentence made of ordinary words, must be rewrapped to 100 or fewer.

100 is a band, not a ceiling you approach from below: a compliant wrapped line runs past 80
characters. Refill prose a file already wraps narrower, and never treat the width you find in a file
as the rule. A document wrapped at 78 or 80 is non-compliant, not a precedent, and `<= 80` is not
`<= 100` - widen it into the 81-100 band. The number is 100 whatever that file currently does.

Some repositories must not be reflowed into the band at all: the owner committed their wrap
deliberately narrower than the band, so treat it as a choice rather than a defect. In such a
repository run the reflow transform in its default over-limit mode only, never point `--band` at it,
and leave the corpus byte-identical.

Keep these units atomic when wrapping; splitting any of them changes meaning or breaks the build:

- an inline code span, a link's text or its target, an MDX `{...}` expression, and a JSX tag with
  its attributes.
- a heading, and any line the renderer treats as one structural unit.
- an `<em>...</em>` element: breaking inside it fails the build with
  `Expected a closing tag for <em>`.

Never let a wrapped continuation line begin with structure. These starts are forbidden: an
ordered-list marker (`N.` or `N)`), `>`, `#`, `{`, a bare `[`, or a JSX tag. A continuation line
starting with `N.` silently becomes a new ordered-list item, and one starting with a tag turns an
inline element into a flow element. A bare `[` is a reference-definition hazard.

One start is allowed: a complete inline link, a bracketed label followed by a parenthesized target.
Its label is followed by a target, never `:`, so it cannot parse as a reference or footnote
definition. It may lead a continuation line.

Example: a continuation line that starts with `[the docs](./docs.md) cover the rest` is allowed.
Continuation lines that start with `2. next item`, `> quoted`, or `# heading` are forbidden. When an
inline JSX element must begin a continuation line, keep the preceding space with `&nbsp;` so the
rendered text does not lose it.

Citation, footnote, and source blocks carry their own alignment. A footnote definition's
continuation lines are indented to align under the label text, so a wider `[^N]:` marker shifts
every continuation line right by the same number of characters; each language or reference chunk
keeps its own line. Preserve that indentation and those breaks exactly - joining or re-indenting
them breaks rendering and the source line alike.

### Mechanical rewrites and formatting transforms

When one rule applies across many files, whether it is a line width, a formatting convention, or a
token substitution, do not hand-edit the files. Write one deterministic transform, dry-run it to
classify every affected line, inspect each class, then drive every selected file through that one
transform. Hand-editing is what produces the inconsistency a rule-based rewrite exists to remove.
Revert the whole batch when an invariant fails instead of patching individual files.

Keep the transform and its verification scripts outside the repository. A scratch directory or
helper script left in the tree becomes a lint or build failure and a commit hazard; use the
temporary-path rule above and retire it when the work closes.

A formatting-only change still needs proof that only formatting changed. Verify in this order:

1. Normalize whitespace and compare the text: the sequence of non-whitespace characters must be
   identical per file.
2. Compare the target set (link targets, URLs, code spans, citation targets) against the committed
   version, not just its count. Equal counts hide a silently rewritten target.
3. Parse both versions with the document's real parser and compare the syntax tree, so a structural
   change cannot hide behind identical text.
4. Run the project's build and lint gates.
5. Spot-check rendered output for the structural facts the parser cannot see.

Report residual exceptions as counted classes with the reason each is irreducibly exempt, and prove
the negative: state how many remaining lines were wrappable, so "every line complies" is a measured
claim rather than an impression.

### Durable prose review

Before a durable Markdown write, scan the complete proposed text with
`bun <agents-root>/scripts/content-writer/prose-cues.ts scan <draft-path>`. If the candidate has no
saved path, send all of it on stdin with `scan -`. Read each marker beside its full paragraph.
Revise only where context shows padding, vagueness, repetition, or unsupported claims; preserve
evidence, quotations, exact commands, scope boundaries, uncertainty, technical precision, register,
and voice. For a `md-guard` edit, finish this review before `begin`, then make the reviewed edit and
run the returned `finalize` immediately. For a Skill Manager proposal, scan its complete snapshot
before `check` or `commit`, never the live baseline or changed atom alone. The read-only fixed
marker list prompts review; it does not identify authorship or set a zero-hit target. Existing gates
decide acceptance.
