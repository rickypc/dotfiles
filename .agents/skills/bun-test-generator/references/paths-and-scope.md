# Test paths and scope

Read this when choosing the canonical test path or the test scope.

For `<project-root>/scripts/run.ts`, use `<project-root>/tests/scripts/run.test.ts`; keep the
`scripts/` subfolder after `tests/`.

For a project-owned SUT, resolve the nearest `package.json` project root. Take the SUT path after
the project root, keeping its subfolders such as `scripts/`. For `<project-root>/scripts/run.ts`,
the canonical test is `<project-root>/tests/scripts/run.test.ts`, not
`<project-root>/tests/run.test.ts`: the SUT subfolder is part of the SUT-relative path, so it stays
in the test path. Keep `tests/` before the full SUT-relative path and use `.test.ts`. General
template: `<project-root>/tests/<sut-relative-path-without-extension>.test.ts`. For a declared
globally owned SUT, use its declared canonical source and test root and record that ownership
exception in the matrix. That ownership exception belongs in the behavior matrix. Never copy or
symlink the SUT to satisfy a path convention. Preserve every SUT subfolder in the test path. For
example, `<project-root>/scripts/run.ts` maps to `<project-root>/tests/scripts/run.test.ts`.

The default scope is `isolated-unit`. In `shared-suite-integration`, the SUT and local helpers
remain real, local relative modules are not registered with `mock.module()`, and
process/filesystem/network/package/global boundaries still require explicit mocks. This scope is an
explicit preservation decision, not a bypass.

For a globally owned browser-runtime exception, the canonical test may live at
`<owner-root>/tests/runtime/<sut-name>.test.ts`; **do not copy or symlink** the SUT. Import `mock`
from `bun:test`; never use `spyOn` or a live `mock` boundary. Use typed `test.each` when partitions
share setup, and do not use `any` or suppression comments. The accepted selector may be `<all>`; the
owning command remains `bun-test-generator.ts`. The exact ownership guard is
`do not copy or symlink` the SUT.
