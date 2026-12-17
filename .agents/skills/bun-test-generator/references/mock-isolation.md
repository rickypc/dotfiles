# Mock isolation and shared consumers

Read this before changing a shared SUT, a shared test, or a module mock.

- An external boundary includes imported modules, filesystem, network, clock, random, environment,
  process, timers, console, globals, constructors, injected instances, browser capabilities, and
  other side effects.
- Bun module mocks may persist across test files. Before a shared SUT, canonical test, or shared
  mock registration change, inventory direct importers, call sites, public command consumers, and
  every same-process test. **If safe isolation is not proven, stop** and ask for the missing
  boundary plan; never mutate the shared harness to make coverage green.
- A top-level `mock.module()` or global mock requires same-process full-suite proof, not only a
  focused-file pass. Built-in module mocks are especially risky: prefer an injected boundary or the
  real platform value when possible; otherwise preserve unrelated exports, restore mutable globals,
  and rerun the full suite to catch test-ordering contamination.
- Test doubles must remain type-safe under the strict project type check. Use complete real shapes
  and typed stubs, never `any` or suppression comments. Do not mutate readonly shared adapters to
  steer a test; use dependency injection or a typed, test-local seam and restore it in a guaranteed
  cleanup path.

### Shared-consumer impact and mock isolation

Before modifying a selected SUT, canonical shared test, or shared mock registration, use
`/knowledge-base` to inventory direct importers, call sites, public command consumers, and
same-process tests. Record consumer, boundary touched, compatibility risk, and focused proof. Prefer
dependency injection, test-local boundaries, or a separate process. Never assume test-file
boundaries or `mock.restore()` remove a registered module mock.

`/knowledge-base` owns the repository-memory contract for this impact map and currently uses the
knowledge-base CLI compatibility backend.

### Shared-suite integration

Use `shared-suite-integration` only when the existing shared Bun process must exercise a real
in-repository helper and the matrix labels it as an integration-preservation test. External process,
filesystem, network, package, and global boundaries remain mocked. Never use this scope to mock the
SUT or leave an external dependency live.
