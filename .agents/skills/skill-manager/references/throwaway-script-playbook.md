# Throwaway script playbook

Use this for any task with many small steps: reading many files, comparing many values, running many
checks. Write one script, run it once, read one answer. This works with whatever tool the session
gives you: a shell tool runs the script file, a code-run tool runs the script text.

## Why

- One script replaces many tool calls, so the task needs fewer round trips.
- The script prints one dense answer, so less text fills the context.
- A script is exact. A long chain of small calls drifts.

## Choose one script before probing

Before the first probe, classify the work:

- One or two trivial reads may use direct tools.
- Three or more small reads, probes, comparisons or checks require one throwaway script. This is a
  hard batching trigger, not an optional optimization.
- Independent probes run together in that script. Keep guard finalization, baseline recording after
  an accepted edit, and the final gate as separate state transitions. A CLI call is not a gate.
- Import the reusable entrypoints in [script-catalog.md](script-catalog.md). Do not spawn one CLI
  per probe, and do not discover a request schema by submitting guessed commands. Read the owning
  contract once; repair the request from its schema instead of repeating malformed invocations.

This prevents the common failure where a task has one logical probe but many model round trips:
`--help`, a read, a failed request, another read, and a validation call each return separately. Put
those probes in one script and print one `RESULT:` plus one `ERRORS:` line.

## What you need first

1. The question the script answers, in one sentence.
2. The paths and values it reads. A missing path or value is a stop: ask, never guess.
3. A folder for the script in the operating-system temp folder, never in the agents root.

## The template

Every script has the parts below. The checker looks for each one by its exact word.

| Part              | What to write                                                   |
| ----------------- | --------------------------------------------------------------- |
| Hypothesis header | `HYPOTHESIS: <what you expect and how this script tests it>`    |
| Attempt marker    | `ATTEMPT: <1, 2 or 3> of 3`                                     |
| Prior failure     | From attempt 2: `PRIOR FAILURE: <what the last script showed>`  |
| Result block      | Print one line that starts with `RESULT:`                       |
| Error list        | Print one line that starts with `ERRORS:`; write `ERRORS: none` |
| Run-log call      | Call `appendRunLog(...)` once, at the end of the script         |

The run-log call writes one short line to the run log, so the next session can see what ran.

## The worked example

It counts the lines of one file that contain a text. Replace each `<placeholder>` with a real value.

```ts
// HYPOTHESIS: <file> has lines that contain <pattern>; this script counts them.
// ATTEMPT: 1 of 3
import { readFileSync } from 'node:fs';
import { nodeFileSystem } from '<agents-root>/utils/filesystem.ts';
import { appendRunLog } from '<agents-root>/utils/skill-manager/run-log.ts';
const errors: string[] = [];
let hits = 0;
try {
  const lines = readFileSync('<file>', 'utf8').split('\n');
  hits = lines.filter((line) => line.includes('<pattern>')).length;
} catch (error) {
  errors.push(String(error));
}
console.log(`RESULT: ${hits} lines contain <pattern>`);
console.log(`ERRORS: ${errors.length === 0 ? 'none' : errors.join('; ')}`);
await appendRunLog(nodeFileSystem, '<agents-root>', `count hits=${hits} errors=${errors.length}`);
```

## Run it

1. Save the script in the temp folder. If the tool cannot save a file, keep the text and check every
   part by eye against the table.
2. Check it: `bun <agents-root>/scripts/skill-manager/throwaway-check.ts <script-path>`. Exit 0
   means it may run. Exit 1 lists each missing part: fix the script, then check again. Never run a
   script the checker rejected.
3. Run it with your tool: `bun <script-path>` in a shell tool, or the script text in a code-run
   tool. A command whose length you cannot predict gets a timeout, or runs in foreground chunks that
   each end on their own. If the output is lost, follow
   [long-running-commands.md](long-running-commands.md).
4. Read only the `RESULT:` line and the `ERRORS:` line. Act on them.

## When it fails

- The first script fails: write a completely different second script. Change the method, not a few
  words.
- The second script fails: write a completely different third script.
- The third script fails: stop. The hypothesis is wrong and the author of the scripts is
  responsible. Report what you tried and what each script showed. Do not write a fourth.
- A script may test several hypotheses at once. Name them `H1`, `H2` and so on in the header, and
  make the `RESULT:` line say which one holds.

## Checklist

1. Write the question in one sentence.
2. Gather every path and value. Ask for a missing one.
3. Write the script from the template in the temp folder.
4. Put every part of the table in it.
5. Run the checker. Fix every missing part.
6. Run the script once.
7. Read the `RESULT:` and `ERRORS:` lines.
8. On a failure, follow the failure rules above.
