---
channel: deslop
spec-version: v2
---

# Deslop channel

Remove AI-writing filler from one passage while keeping every number, name, and claim. This channel
never judges style beyond the banned list: a candidate either clears the list or it does not.

## Input

The caller supplies one passage of prose from an instruction document and nothing else.

## Banned filler

Delete these and their close variants wherever they add no information:

- `It is important to note that`, `It is worth noting that`, `It should be noted that`
- `In today's fast-paced world`, `In the ever-evolving landscape`
- `seamlessly`, `robustly`, `leverage` as a verb, `utilize` where `use` fits
- `delve into`, `unlock the power of`, `game-changer`, `cutting-edge`
- `rest assured`, `look no further`, `the possibilities are endless`
- `furthermore`, `moreover`, `additionally` where they only connect two loose sentences
- `comprehensive`, `holistic`, `streamlined` where they only praise the subject

A banned word that carries a quoted name, a code identifier, or a numbered obligation stays as it
is; the guard preserves those spans and so does the rewrite.

## Method

1. Read the passage once and mark every span inside backticks and every number.
2. Delete each banned phrase that adds no information, and repair the sentence it left behind.
3. Keep every sentence that carries a rule, a number, a name, or a boundary.
4. Do not shorten a rule to hit a length target and do not add a new rule.
5. Return the passage with its original structure: same headings, same list markers, same links.

## The three strategies

Each candidate applies a different strategy, so the three texts are three different rewrites and
never collapsed copies of each other. When two strategies would land on the same text for a short
passage, the second one goes one step further rather than repeating the first.

- **A - de-filler.** Delete every banned phrase that adds no information and repair each sentence it
  left behind. Sentence count and heading structure stay as they were.
- **B - de-filler and merge.** Everything A does, then merge adjacent short sentences that say one
  thing, so the passage reads as fewer, fuller sentences. Never merge two sentences that each carry
  their own rule, number, name, or boundary.
- **C - minimal touch.** Delete only the banned phrases and repair only the grammar they broke.
  Leave every sentence boundary, every list marker, and every word that is not on the banned list
  exactly as it was. This is the smallest edit that clears the banned list.

## Response contract

Reply with exactly three labeled candidates and no prose outside them:

```text
A: <strategy A>
B: <strategy B>
C: <strategy C>
```

The three candidates must be three different texts. A set with two identical candidates is refused
and re-asked, not repaired in place.

The caller picks one candidate and the guard verdicts come attached. A candidate that loses a number
or a backticked span is rejected, not repaired in place.
