# Instruction gates, atom maps, and behavioral evaluation sessions

### Behavioral evaluation sessions

Use the active harness's in-session LLM for behavioral target, grader, and reflection roles across
Codex, Claude, Antigravity, and other harnesses. Do not call a separate provider or model API for
these roles. Start fresh isolated sessions and keep labels, expected outcomes, parent history, and
held-out cases out of target and reflection context.

Capture the session IDs and any model/runtime details exposed by the active harness. Mark omitted
optional fields `unavailable`; never infer them from model output or child self-report. Immediately
before each target/grader pair, the caller creates a fresh UUIDv4 `runId`, includes it in both
requests, and binds the root manifest's stable `evaluationId`, echoed ID, case/session envelope,
owner/case/run index, input and prompt fingerprints, and evidence hashes in the receipt. A matching
`runId` correlates these artifacts; it is not cryptographic authentication or proof that a reported
tool was invoked. A target's runId-bound `toolTrace` may be used as `reported-in-session` evidence.
Keep that label in the case receipt and aggregate. The grader may judge whether the reported trace
is consistent with the task, output, diff, and fixture, but must not describe it as an independently
verified harness event log. Missing runId linkage, a required response/session envelope, or input
binding blocks receipt admission. Gemma 4 E2B stays the separate local comprehension reader and does
not replace the in-session behavioral LLM.

### Gate diagnosis

When a gate returns a diagnosis, read its complete output before editing. Compare the reported
failure, expected result, quoted source rule, and candidate diff. Treat the gate's classification
and quoted source as evidence; treat its proposed repair as a hypothesis to verify. If the issue is
placement and the source already supports the expected result, preserve the rule's wording and
meaning and move it directly beside the action or output it governs. Never reverse an order or
priority to fit a wrong answer. A held-out count is only a regression signal: use visible training
evidence and the candidate diff to guide the next distinct source edit; never infer or seek hidden
probe text. Keep a rejected candidate as the working source for the next repair; do not restore the
baseline solely because the gate rejected. Never measure the same candidate twice without an
intervening source edit. When a target is accepted, preserve it unchanged and move to the next
target.

When the active runtime has an approved host/GPU route, run the gate and continue the retry loop
yourself. If the sandbox blocks GPU access and no approved host route is available, finish the edit
and local checks, then give the user the exact record command and working directory and wait for its
output. After a rejection, make the next source edit from permitted evidence and request the next
run without asking whether to continue.

Complete all required Markdown reflow before refreshing a manifest source hash or running
`instruction-gate record`. Reflow changes the document fingerprint even when it only wraps lines.
Revalidate after reflow. Any later edit or reflow makes the receipt stale and requires a new record.

### Closeout batch and hidden-character sanitizer

After the complete implementation batch:

1. Run the focused checks for changed behavior and affected boundaries.
2. Run the hidden-character sanitizer over every changed file, then over the workspace, before the
   final gate:

   ```text
   bun <agents-root>/scripts/sanitize-hidden.ts .
   ```

   This strips zero-width and soft-hyphen characters, BOM, non-breaking and weird dashes to ASCII
   "-", and stale control bytes from every text file under the working tree (recursively, in
   parallel, skipping `.git`, `build`, `coverage`, `node_modules`, `playwright`, `*.html`, and
   binary extensions). The command above is a dry-run preview and never modifies files; files change
   only with the explicit `--write` flag. Review the preview, then apply it once, immediately before
   the final gate:

   ```text
   bun <agents-root>/scripts/sanitize-hidden.ts . --write
   ```

   NEVER pass `--write` without having just reviewed a dry-run of the exact same scope: the write
   pass rewrites files in place and cannot be undone. Re-diff after the run so any sanitized line is
   part of the same closeout batch.

3. Run the selected project final gate exactly once.
4. If it fails, collect all compatible repairs, apply them as one repair batch, and run the same
   final gate exactly once again.

### Atom maps

Every instruction and skill document has an atom map under `<agents-root>/evals/`, with no exception
and no opt-out. A new or renamed document is incomplete until it has its comprehension set and its
atom map: draft the set with `/loom skill comprehension <agents-root> <doc-path>`, run
`/loom skill atoms <agents-root> --write`, and run `/loom skill audit <agents-root> --check` before
closing the work. `bun run test` fails when a document has no atom map or a map fails its audit, and
`instruction-gate record` refuses a document without one.

Generated skill packages are the one carve-out from "no opt-out". An installed runtime plugin writes
skills into the skills directory and treats its own central store as the source of truth, so no
instruction lifecycle can ever give them a comprehension set or an atom map, and auditing one
reports a failure the owner cannot repair. Every deterministic scan therefore skips a skill
directory whose name starts with `evolve-`, the generator's namespace. One run widens its own scope
by setting `AGENTS_SCAN_IGNORE_SKILLS` to a comma-separated list of prefixes, which replaces the
default rather than extending it. The list lives in `utils/scan-ignore.ts` and covers
`validate/skills.ts`, `instruction-gate verify`, and the atom-map lane of `bun run test`.

Edit these documents only through `/loom skill propose`, `skill check`, and `skill commit`; `commit`
is the only path that writes the instruction file, and it refuses a verdict that selected no
candidate or is stale for the document, the atom map, or the probe set. A skill description is the
one exception: it changes only through `instruction-gate record descriptions`. Check each edit once
with one batched objective-reader run, at most three attempts per target; a third rejected attempt
stops with the diagnosis for the document owner. A receipt never regresses:
`instruction-gate record` rejects an edit that loses a passing probe.
