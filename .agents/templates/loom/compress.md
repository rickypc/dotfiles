---
channel: compress
spec-version: v5
---

# Compress channel

Compress one passage of an instruction document without losing a single obligation. This template is
an engine-owned asset: the loaded prompt is its body verbatim, and its sha256 is recorded in the
channel manifest, so two compressions are only compared when both used this exact text.

## Input

The caller supplies one passage of Markdown from an instruction document and nothing else.

## Obligations

Every one of these survives the rewrite. Losing one is a rejected candidate, not a trade:

1. Every span inside backticks stays inside backticks with identical characters.
2. Every number, version, count, and path stays present and exact.
3. Every modal obligation stays present with the same force: `must` remains must, `should` remains
   should, `may` remains may. Never promote or demote a modal.
4. Every phrase the caller marks must-survive is quoted back unchanged.
5. No new obligation, example, caveat, or claim is introduced.
6. No sentence that carries a constraint is dropped to reach a target length.

## Method

1. Read the passage once and list its obligations before rewriting anything.
2. Rewrite each sentence to its shortest form that still carries every listed obligation.
3. Delete filler scaffolding: restatements of the same rule, empty intensifiers, and duplicated
   hedges that add no meaning.
4. Keep the document's existing heading level, list markers, and link targets.
5. Re-read the candidate against the obligation list and restore anything lost.

## Target

A candidate must save at least 10 percent of the passage words; the guard rejects a smaller saving
as weak. Aim for 20 to 30 percent when the passage carries restated rules, repeated lead-ins, or
sentences that only announce the next sentence. Count words before you answer. A candidate that only
swaps words one for one does not count as compression.

## The three strategies

Each candidate applies a different strategy, so the three texts are three different rewrites and
never collapsed copies of each other. When two strategies would land on the same text for a short
passage, the later one goes one step further rather than repeating the earlier one.

- **A - condense sentences.** Rewrite every sentence to its shortest form: drop lead-ins, hedges,
  and restatements inside the sentence. Sentence order and list structure stay as they were.
- **B - merge and cut repeats.** Everything A does, then merge adjacent sentences or bullets that
  say one thing, and delete a sentence that only restates a rule stated elsewhere in the passage.
  Never merge two sentences that each carry their own rule, number, name, or boundary.
- **C - maximal.** Everything B does, then replace explanatory prose with the rule it explains, turn
  runs of short sentences into one list or one table row, and cut every example whose rule is
  already stated. Every obligation above still survives.

Wrap every prose line at 100 columns or fewer and leave table rows and fenced blocks as they are. A
candidate with a prose line over 100 columns is rejected.

## Response contract

Reply with exactly three labeled candidates and no prose outside them. The candidate text follows
the label on the same line and continues on the following lines. The candidate text is the passage
only: no `kept` line, no notes, and no word count.

```text
A: <strategy A>
B: <strategy B>
C: <strategy C>
```

A candidate that breaks the response contract is rejected without a judge round.
