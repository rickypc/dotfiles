# Authoring rules for skills and instruction documents

- Keep normal-path guidance inline, branch-only detail in one owned reference, and external sources
  only for authority or discovery that cannot be co-located. Prune duplicate, stale, no-op,
  speculative, negation-only, and fluffy prose.
- Prefer the smallest clear command example, table, or text diagram before prose. Keep prose for
  decisions, boundaries, predicates, and proof that the example, table, or diagram cannot express.
- Freeze the quality matrix before a skill change. Each case needs typed assertions, failure mode,
  repair boundary, and independent verifier; never weaken the matrix or reuse stale evidence.
- Resume or prepare the matching quality-engine review before editing. Missing review state blocks a
  governed edit; missing GPU access does not block authorized work. Complete the edit and available
  checks, then use the GPU handoff in the execution chain. Never claim a gate passed before checking
  its output.
- For edits, process one Markdown source at a time. Only use begin, edit, and finalize when changing
  the source: call `md-guard begin <absolute-markdown-path>` immediately before editing, edit
  only the returned source in the same session, then call the exact returned
  `md-guard finalize <absolute-markdown-path>` action immediately and require the `done` receipt
  before opening another transaction or running unrelated work. The `edit` step is the caller's file
  edit, not a `md-guard` command; the standalone tokens `begin` and `finalize` name the two
  `md-guard` actions. Preserve protected tokens, runtime configuration, ignored state, backups,
  and locks.
- If a Markdown guard or finalization fails, preserve the backup and lock. Before declaring a
  blocker, search the private knowledge base and persistent user memory for recovery matching the
  exact error. Verify any recovery against the owning skill and current state; apply only a
  supported recovery. If none applies, report the exact failure and preserve the transaction state.
  Never manually alter or discard its backup or lock, or start a replacement transaction for that
  source.
- For global `.agents` roots, read `.agents/.gitignore` before inventory. Never edit protected
  `.agents` configuration files such as `.gitignore`, `biome.jsonc`, `bunfig.toml`, `LICENSE`,
  `NOTICE`, `package.json`, or `tsconfig.json`.
- Keep the skill body below 500 lines and about 5,000 tokens. Use progressive disclosure and
  focused, relative, one-level links. Reusable guidance uses placeholders, not machine-specific
  paths.
- Never put personal information in an instruction, a skill, a reference, an example or a test
  query: an email address, a phone number, a person's name or username, a real name in a home path,
  a company, customer or private project name, or a credential. Write `example` for a name and a
  placeholder such as `<user>` or `<project-root>` for a path. Name a technology only when the
  skill is about it. `bun scripts/validate/instruction-size.ts` fails any document that holds an
  email address, a phone number or a person's name in a home path.
- Write skill descriptions as concise, imperative trigger guidance: state the user intent and job,
  relevant indirect contexts, useful keywords, and neighboring boundaries; limit them to 1,024
  characters. The `description` field owns activation; `argument-hint` does not control activation.
  Do not add a competing `trigger` field. Test trigger changes with balanced, realistic positive and
  near-miss negative prompts and repeated runs through the actual registered agent where available.
  Keep `argument-hint` only as a compact caller/UI hint. When `Usage` exposes caller-supplied
  arguments, provide a matching hint; omit it only when the skill accepts no caller input.
- For output evaluations, compare clean with-skill and without-skill or prior-version runs. Vary
  wording and edge cases, inspect assertion-level evidence, use deterministic checks for mechanical
  claims, review actual outputs, and record timing, token use, variance, and pass-rate changes.
- Prefer one-off commands for existing tools. Bundle repeated or fragile logic in `scripts/`, use
  skill-root-relative paths, document dependencies, and pin versions when reproducibility matters.
  Scripts must accept inputs through arguments, environment, or stdin, expose concise `--help`, emit
  structured output, and give errors that state the problem, expected input, and next action.
- Capture materially repeated workflows as reusable guidance: stable inputs, ordered steps,
  boundaries, validation, and recovery. Make the act-check-react loop explicit: perform the action,
  verify with the named check, and react to its result at that boundary. Preserve human judgment as
  escalation or decision points, not hardcoded verdicts. Keep extracted guidance generic; omit
  session-specific tools, paths, and one-off payloads.
- Wrap every Markdown file you edit with the reflow transform, never by hand. Preview with
  `bun <agents-root>/scripts/content-writer/reflow.ts <changed-files>` and `--band`; apply with
  `--write` and `--band`. Greedy max-fill brings prose lines as close to 100 columns as possible,
  never exceeding 100, while keeping links, code spans, and parentheticals whole.
- Keep the seven section headings as a skill document's architecture. For an existing skill, map
  content ownership first, rewrite the entire source in place, move retained content under one owner
  or nested subsection, and remove superseded blocks. A heading count alone does not prove cohesion;
  never leave a detached second half or add filler. Sections need not have equal length. Map every
  retained paragraph, table, code block, and branch rule to one owning section or linked reference.
  A retained block that fits none of the seven sections goes to a linked reference, never to an
  eighth section or a detached second half. Never prepend a seven-section shell, append the old body
  after section 7, or duplicate the invocation catalog.
