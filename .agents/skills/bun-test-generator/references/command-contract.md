# Command contract and boundary validation

Read this before invoking the generator or a delegated checker.

Before invoking any generator or delegated checker, read the owner's usage, parser, and
implementation contract. Verify argument count, positional meanings, source-versus-path transport,
exact SUT module specifier, and JSON schema. Repair a rejected invocation before retrying; never
repeat malformed input.

For boundary validation, `sutSource` and `testSource` are source strings and `sutModuleSpecifier` is
the exact import specifier used by the test:

```bash
bun <agents-root>/scripts/bun-test-generator/index.ts validate-boundaries '<json-with-sutSource-testSource-sutModuleSpecifier-and-optional-preloadSource>'
```

The validator fails if the SUT specifier is passed to `mock.module()`; only other module specifiers
are mockable. Add `"scope":"shared-suite-integration"` only when the shared condition is factual. A
project whose test runner injects `bun:test` globals through a preload passes that preload source as
`preloadSource`; the per-file `bun:test` import and mock import are then satisfied by the preload.
Global-boundary detection matches executable code only, so comment mentions never trigger a
boundary.

The test-integrity contract says: **Name the production change that should make it fail** before
writing the body, execute the **real selected SUT**, and use a mutation check. Mock responses mirror
the **complete real shape**; test-only cleanup belongs in **test utilities**, not production
classes. The exact module rule remains **`mock.module()` for every imported module** other than the
SUT.
