---
channel: compress
spec-version: v4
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

## Response contract

Reply with exactly one fenced block and no prose outside it:

```text
compressed: <the rewritten passage>
```

Then one fenced block listing anything you had to keep verbatim:

```text
kept: <each kept obligation, one per line>
```

A candidate that breaks the response contract is rejected without a judge round.
