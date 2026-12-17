# Review-surface lessons (worked example)

The distilled lessons from the session that produced this skill: a 63-turn audio session reviewed 83
generated audio tracks plus about 20 word probes. The mechanism was built by hand, learned the hard
way, and every lesson below cost the human real time or nearly invalidated his review. Read this as
the worked example the skill's rules generalize, not as audio-specific advice.

## 1. The threshold

Ask first: would the normal single-question tool work? If the answer is no - because there are more
than about three items, because the item needs sight, hearing, or muscle memory, or because the
items are independent of each other - the review needs a dedicated surface.

## 2. Two groups, and the second is the one under review

Experiments and clarifications on top, then the full list. When a conclusion is reached, the
experiment group is _emptied_ and its answer applied to the full list, so the surface converges
instead of accumulating.

## 3. One text, one fact - the contract that must never break

The worst failure of the session: the page _derived_ its displayed text from the current rules while
playing audio built under _earlier_ rules, so the human reviewed artifacts that no longer existed
and wrote notes against a phantom. The structural fix: **the exact payload is embedded in the
artifact itself** - here, the fed string in each audio file's metadata comment - and the surface
reads it back out of the artifact rather than recomputing. Anything displayed alongside an artifact
must come from that artifact. A missing payload renders an explicit `STALE` marker, never a guess
and never silence.

## 4. A rule change invalidates every artifact

Derived artifacts carry the rules of their creation moment. Rebuild all of them before showing any,
or the reviewer is misled. This is a hard rule.

## 5. Show the full text, always

A row printed with an ellipsis in the middle, or a paraphrased description instead of the actual
payload, cannot be compared by ear or by eye. The human's exact words: _"if you listed a sentence,
my assumption that sentence is the one that you use to generate the audio, otherwise why we even
bother with the review page."_ Only a collapsed-header preview may be truncated; the open row shows
everything.

## 6. Make the diff visible

Render original versus fed side by side, removals struck in red, additions in green, at word
granularity with character-level refinement on adjacent changed pairs. The human cannot remember a
long original; the diff is what makes review fast instead of requiring recall.

## 7. Give each item the same controls

A `correct` flag, a free-text note, and an explicit statement of _what the item isolates_ - which
single variable it varies. The note field is where root causes come from: decode them, don't
transcribe them.

## 8. Verified rows collapse

Checking `correct` collapses the row and tints it, so the remaining queue stays navigable over
dozens of items.

## 9. Publish cost and statistics

Per-item generation time, output size, chunk count, and a header total. Those numbers turned
"why is this phrase different?" from a mystery into a measurement, and they tell the human where the
expensive and anomalous items are.

## 10. Serve the sensory channel directly

An inline player or inline viewer beats a download link every time; the human must be able to
audition or look without leaving the page.

## 11. A local, byte-identical copy of the reference

When a human compares against an external artifact - here, a live demo page - serve a
_verified-identical local copy_ beside the review surface. It settled a 40-minute dispute about
whether "different files" explained a sound difference. Verify the local copy really is identical
(hashes and sizes) before relying on it.

## 12. It does not need to be a web app

Any channel works - web server, file-per-item plus a manifest, terminal UI - but a small local HTTP
server is the cheapest way to deliver text + audio or image + interaction + persistence. Pick the
channel from the artifact, not from fashion.

## 13. Persist state to a file, and make it inspectable

The human's flags and notes live in one JSON file on disk so they survive reloads and can be read by
the agent directly.

## What the session's own implementation proved about generalization

The producing session's server (the reference implementation to generalize, never to copy) carried:
the two groups, fed text read out of each audio file's metadata comment, an explicit `STALE` row for
a track with no comment, a word-granularity diff with character-level refinement, a per-row
`correct` checkbox plus note field, verified-row collapse and tint, a stats line with per-track
generation seconds and chunk counts plus a header total, inline players, `/save` and `/state`
endpoints over one JSON state file, and a `/demo/` route serving a byte-identical local copy of the
external reference page. None of that is audio-specific; the shared mechanism is the manifest, the
pairing, the sweep, the diff, and the state file.
