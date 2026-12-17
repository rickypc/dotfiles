# Running the objective reader

- The objective reader is the pinned local Gemma 4 E2B model. It answers each probe from the
  document alone, so a probe it gets right proves the document is clear. Child-agent answers never
  replace it.
- Do not call the reader by hand. `bun <agents-root>/scripts/evals/index.ts measure <label> <skill...>`
  compiles a promptfoo configuration whose provider is `scripts/evals/reader/provider.ts`. Promptfoo
  calls the provider once per probe, and the provider sends each question to one shared model host.
- The host loads the vendored bundle in `vendor/gemma-4-e2b/` once, and each document is read once;
  every later question on it takes under a second. The reader needs the `webgpu` package and a GPU
  adapter, and it runs on macOS (Metal through Dawn) only.
- The first run downloads Google's Gemma 4 E2B weights once into the Hugging Face cache (`HF_HOME`,
  else `~/.cache/huggingface`), verifies every file, and records the revision. Later runs need no
  network. Set `NODE_EXTRA_CA_CERTS` only when a re-signing network breaks the download retry.
- Per-document capacity: the context for a document is its characters divided by 2.5, plus 512
  output tokens, rounded up to a 1024 step, between 8192 and 131072 tokens. A longer document fails
  with reason `too-long`.
- The limiter admits a probe when a slot is free and its estimated memory fits 75% of the memory
  free right now, so a quarter stays free. It samples the free figure on every arrival and release.
  The instance count is a ceiling that the engine sets from the largest document's capacity. A lone
  probe always enters, and its shortfall is printed as a notice; capacity is never cut to force a
  fit.
- An unparseable reply scores as a miss: `NONE` for a document probe, `UNPARSEABLE` for a router
  probe.
- Failure reasons in the `reason` field: `failure`, `no-adapter`, `integrity`, `missing-dependency`,
  `too-long`, `rejected`.
- In a sandbox the reader finds no adapter and fails with `no-adapter`. Run the same `measure`
  command through the shell tool without the sandbox; the shell can reach the GPU, so the user does
  not run it. Never substitute child-agent answers.
- To learn why the reader missed a probe, read the failed ids in
  `<tmpdir>/agents-measure/<label>.txt` and the probe's `evidence` sentence in the corpus, then
  check whether the document states that sentence plainly. Treat the finding as a lead, check it
  against the document, and edit only on train failures.
