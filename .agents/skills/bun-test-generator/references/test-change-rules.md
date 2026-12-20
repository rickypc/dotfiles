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

## Property tests and data providers

- Add a property test next to the mocked unit tests. It never replaces or weakens one.
- Import `fast-check` (exact version `4.11.0`) as `fast-check`.
- A property test file mocks every boundary of the file under test, like any other test. No live
  boundary.
- Write scenarios as a table of cases with `test.each`, so the behaviors show at a glance.
- Keep asserts few and simple. Never write a long assert chain.
- Look for these properties: round-trip, idempotence, invariant, ordering, never throws on any
  input.
- A pure function with no meaningful property is recorded as not applicable, with the reason.
- There is no mutation-testing step and no testing of the tests.
