# Test change rules

- Never add an unbounded top-level `mock.module()` to a shared Bun suite. Bun mocks can persist
  across test files in one process; prove compatibility for every same-process consumer, or use
  test-local injection/an isolated boundary.
- For every JavaScript/TypeScript test change, invoke `/bun-test-generator` first, then use the real
  SUT - the system under test itself - with every external boundary mocked, run
  `validate-boundaries`, and then use `/biome-checker` on selected paths. A passing test, coverage
  result, or skill validation cannot substitute for the required generator receipt. Do not use
  `mock.restore()` as proof that a shared same-process mock is isolated.
- For retained browser acceptance coverage, invoke `/playwright-test-generator` with the selected
  project's local runner.
