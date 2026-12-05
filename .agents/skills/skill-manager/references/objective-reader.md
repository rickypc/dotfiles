# Running the objective reader

- Run the built-in local reader to answer a document bundle with no human step:
  `bun <agents-root>/scripts/objective-reader/index.ts <bundle> <answers>`. Both arguments are
  absolute paths: the bundle is the saved output of `train bundle`, the answers file feeds
  `train measure`.
- The reader needs the `webgpu` package (`bun add webgpu` in the agents root) and a GPU adapter. Its
  first run downloads only Google's Gemma 4 E2B weights, once, into the standard Hugging Face cache
  (`HF_HOME`, else `~/.cache/huggingface`), verifies every file, and records the revision so later
  runs need no network; nothing is stored in the agents root. When the network re-signs connections
  the reader retries with the system trust store; set `NODE_EXTRA_CA_CERTS` only if that retry also
  fails.
- The built-in reader is the pinned local Gemma reader. Child-agent answers do not replace it.
- Exit codes: 0 answered, 1 failure; the failure envelope `data.reason` is `failure`, `integrity`,
  `missing-dependency`, `no-adapter`, or `too-long`.
- When the process is sandboxed it finds no adapter and fails with reason `no-adapter`. This does
  not cancel authorized work. Finish the edit and available checks, then give the user the exact
  blocked GPU command in a fenced block with its working directory and ask them to run it. Wait for
  them to paste the output before closeout. The sandbox attempt writes no receipt and cannot pass
  the gate. Do not substitute child-agent answers for the pinned reader.
- An unparseable reply is written as `NONE` (a document) or `UNPARSEABLE` (a router) and scores as a
  miss.
- The reader runs on macOS (Metal through Dawn); it is not meant for any other platform.
- To learn what the objective reader finds hard, run
  `bun <agents-root>/scripts/objective-reader/index.ts suggest <bundle> <failures> <suggestions>`.
  `<failures>` is a JSON array of train misses, each with `id`, `query`, `expected`, and `given`.
  For every miss the reader quotes the sentence it relied on, says what was hard to read, and
  proposes a clearer replacement. Treat the output as a lead: check each proposal against the
  document before editing. The deterministic validator requires these fields in this exact order:
  `Issue`, `Rule`, `Derived answer`, `Option text`, `Reader answer`, `Repair`, `Check`.
- `bun <agents-root>/scripts/objective-reader/index.ts batch <batch-json>` answers many bundles in
  oneprocess, loading a fresh model for each document, so every answer matches the single-document
  run. A shared session kept the previous document's cached prefix and flipped one probe in a parity
  check. Do not call it by hand: `instruction-gate evaluate-batch` builds the batch file and scores
  the answers (§12).
- The runtime bundle is vendored in `vendor/gemma-4-e2b/` with its origin, license status, and two
  edits recorded there. The edits let the reader keep the cached document prefix between questions
  and size the context from the document (up to the model limit of 131072 tokens). The document is
  read once, then each question takes under a second. The reader logs load, warmup, first-token,
  per-query, and total times.
