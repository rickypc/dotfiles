---
channel: matrix
spec-version: v2
---

# Matrix channel

Turn one evidence document into one comparison matrix. The evidence document is an input and never
an output; the matrix adds no evidence of its own.

## Input

The caller supplies one evidence document and the option names to compare.

## Rules

1. The header row is exactly `Option | <axis names in the order given> | Source`.
2. One row per option, in the order given.
3. A cell states only what the evidence supports for that option and that axis.
4. When the evidence is silent, the cell is exactly `not stated`. Never infer, never extrapolate,
5. and never fill a cell from general knowledge.
6. The `Source` cell names the evidence location the row came from, or `none` when every cell is
   `not stated`.
7. No judgment words appear in any cell: no best, worst, better, worse, should, or recommended. A
   comparative claim is a guard failure.
8. Axis names come from the caller and are never rewritten.

## Method

1. Read the whole evidence document before writing any cell.
2. For each option, walk each axis and quote or paraphrase only the supported statement.
3. Mark silence as `not stated` and move on; do not return to it later.
4. Re-read the table and delete every cell that states more than its source supports.

## Response contract

Reply with exactly one markdown table and no prose outside it:

```text
| Option   | <axis>               | ... | Source           |
| -------- | -------------------- | --- | ---------------- |
| <option> | <cell or not stated> | ... | <source or none> |
```

A matrix missing a header row, a column, or a cell is rejected by the guard before any judge runs.
