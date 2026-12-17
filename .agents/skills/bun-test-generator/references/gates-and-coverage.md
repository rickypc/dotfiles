# Gates and coverage

Read this before claiming a test change complete.

- Focused coverage is diagnostic, never completion proof. After focused tests, run the configured
  full project gate in the same runner context. When the project exposes these lanes, run
  `test:lint`, `test:unit`, and `test:type` separately and retain one receipt for each; use the
  exact configured equivalents when names differ. **Every lane must exit 0** with no test failures,
  TypeScript diagnostics, or lint errors before claiming completion. A focused green result is never
  a final handoff.
- Coverage closure must identify the selected SUT files and report 100% of the configured
  function/line metrics (or the project's explicit equivalent) for those files, verifying the
  coverage table shows 100.00% functions and 100.00% lines for every one of them before proceeding.
  The configured coverageThreshold does not reliably fail a function-coverage gap (a 90.70% function
  file has passed a configured run), so reading the per-file percentage is the agent's explicit
  check, never deferred to the run exit code. Aggregate coverage alone is insufficient. Retain the
  selected-SUT coverage receipt alongside the full-gate receipts.

## Completion

Success returns the canonical test source, frozen behavior matrix, shared impact receipt when
applicable, boundary-validation receipt, static-check receipt, focused test/coverage result,
separate full-gate receipts for `test:lint`, `test:unit`, and `test:type` (or exact configured
equivalents), and mutation-check result. The real SUT, explicit mock assertions, independent
expected values, selected-SUT 100% coverage, and every lane exiting 0 establish proof. No partial
receipt, aggregate coverage result, or focused green run can close the task.

Failure names the unmocked boundary, SUT mock, unsafe shared registration, missing contract, weak
assertion, mutation gap, failed command, or path owner. Do not change the SUT, test location,
configuration, or dependencies to make a receipt green.
