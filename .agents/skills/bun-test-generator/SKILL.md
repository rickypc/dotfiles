---
name: bun-test-generator
description: >-
  Use only for bun:test unit tests of TypeScript or JavaScript source files, whether the user calls
  them tests, test files or specs: a request for specs of a util file is this skill. It writes,
  repairs and converts them so the real file under test runs with every outside dependency mocked,
  with a mutation check, 100 percent coverage and a green gate. It keeps tests in step with their
  source files: when a source file is renamed, moved or deleted, its test file is renamed, moved or
  deleted too, including an orphaned test that now fails on import, and tests whose mocks leak into
  other test files are repaired. Not for pytest, Go or other test runners, not for only running a
  suite, and not for implementing the code under test.
argument-hint: <sut-path> <all|method-list|method-range>
---

# Bun Test Generator

## 1. Role & Scope

This skill owns quality-focused TypeScript Bun test generation and conversion for one selected
JavaScript or TypeScript system under test. It is a mandatory pre-edit gate for every test addition,
conversion, repair, rename, or deletion, including work initiated by `/aidx`. It retains behavior
evidence with the real SUT and explicit boundary proof; `/playwright-test-generator` owns accepted
browser flows.

## 2. Usage

```text
/bun-test-generator <sut-path> <all|method-list|method-range> # generate focused tests for the selected SUT scope
```

Required: one selected JavaScript or TypeScript SUT path and one test scope. Run this skill before
editing the selected test surface.

## 3. Immutable Operational Rules

- Keep the selected SUT real. Mock every external boundary before exercising it; **Mock every one
  with `mock()`** and use **`mock.module()` for every imported module** other than the selected SUT.
  Example: the SUT imports `./helper.ts` and `node:fs`. Register `mock.module()` for both of them
  and keep only the SUT real.
- A live boundary, bare console, or SUT mock is a hard failure.
- Freeze a typed behavior matrix and shared-consumer impact map before test edits. Each row names
  behavior, condition/boundary, expected outcome, external mock, assertion, failure mode, repair
  boundary, and an independent verifier.
- Test observable behavior and meaningful side effects across relevant partitions. Reject
  existence-only, tautological, mock-only, integration, live-boundary, and coverage-filler tests.
  Negative paths assert the returned error/normalized result and absence of unintended side effects.
- **The skill MUST ALWAYS mock every external dependency used in generated tests**, including
  temporary file creation, file writes, removals, process spawns, and any OS interaction.
- If a dependency contract cannot be mocked without guessing, stop and ask for that contract. A
  passing test, coverage report, `/biome-checker`, or all-skill validation cannot substitute for
  this gate.
- Mock isolation, coverage, and the full gate each have a reference below; read it before the
  matching step.

### Anti-patterns and countermeasures

See [references/lessons-learned.md](references/lessons-learned.md) for documented patterns that
cause hanging or slow tests and their fixes:

- `<pattern:hanging-stdin>` - inject stdin as mockable dependency
- `<pattern:real-timers-in-tests>` - use fake timers with `advanceTimers()`
- `<pattern:unmocked-external-boundaries>` - mock every boundary with `mock()`/`mock.module()`
- `<pattern:missing-afterEach-cleanup>` - clean up timers/streams in `afterEach`
- `<pattern:slow-test-anti-patterns>` - table of slow patterns vs fast alternatives
- `<pattern:mock-module-rule>` - `mock.module()` for all non-SUT imports

## 4. Input & Context Schema

- **Required:** One SUT path and `all`, a method list, or a method range.
- **Optional:** An existing selected Jest test for conversion and the factual
  `shared-suite-integration` scope when the canonical suite requires it.
- **Context:** Project or declared owner, canonical test path, SUT import graph, behavior matrix,
  external-boundary contract, same-process consumers, project test command, and static-check owner.
- **Unknowns:** Missing module/global, unresolved canonical test owner, unsafe mock isolation, or
  unknown boundary behavior is a stop-not a reason to leave a dependency live.

The default scope and the exceptions are in the scope reference.

## 5. Ordered Execution Chain

```text
SUT and scope -> impact map -> behavior matrix -> isolated tests
              -> focused checks -> final gate and evidence
```

1. **Intake:** Resolve the SUT owner, nearest package or declared shared root, canonical test path,
   selected methods, import graph, external boundaries, shared consumers, and same-process test
   scope.
2. **Matrix:** Name the production change that should make each test fail, freeze meaningful input
   partitions and expected values independently of the SUT, and record every mock plus observable
   assertion.
3. **Generate or convert:** Generate a typed Bun test at the canonical path or convert the selected
   Jest test. Register every dependency mock before dynamically importing the real SUT; do not alter
   the SUT or project config.
4. **Validate and test:** Run `validate-boundaries` with source strings and the exact SUT module
   specifier, then `/biome-checker` for the test. Run the selected Bun coverage command and relevant
   focused tests, then run the configured full project lanes (`test:lint`, `test:unit`, and
   `test:type` or their exact equivalents) independently in the same runner context. Re-run every
   affected lane after mock or fixture repairs. Perform a mutation check for wrong branches,
   arguments, side effects, defaults, and malformed or boundary inputs. Do not close on coverage
   alone.
5. **Retire or hand off:** Remove a legacy Jest test only after Bun validation and every relevant
   gate passes. Return boundary, isolation, test, or gate failures without weakening the matrix.

## 6. Output & Completion Contract

Success returns the canonical test source, the frozen behavior matrix, and one receipt for every
gate lane, with the real SUT exercised and every lane exiting 0. Failure names the unmocked
boundary, SUT mock, unsafe shared registration, missing contract, weak assertion, mutation gap, or
failed command. The full completion list is in the gates reference.

## 7. Evaluation Anchors

- **Canonical:** A selected SUT receives partitioned typed tests, with the real implementation
  exercised and every external boundary mocked and asserted.
- **Boundary:** A live network/global, mocked SUT, unknown dependency contract, or unproven shared
  mock isolation is rejected.
- **Challenge:** A shared suite forces an impact map and same-process proof; the candidate must
  **Reject filler** and keep `mock()`/`mock.module()` at the correct boundary.
- **Independent verifier:** Boundary validation, static checks, focused Bun tests, coverage/mutation
  checks, and the project gate independently verify the test.

## 8. Where to read more

| Need                                         | Read                                                      |
| -------------------------------------------- | --------------------------------------------------------- |
| Canonical test path, scope, input schema     | [paths-and-scope.md](references/paths-and-scope.md)       |
| Shared consumers, module mocks, shared suite | [mock-isolation.md](references/mock-isolation.md)         |
| Focused coverage, lanes, completion proof    | [gates-and-coverage.md](references/gates-and-coverage.md) |
| Generator and boundary-validation commands   | [command-contract.md](references/command-contract.md)     |
| Hanging and slow test patterns               | [lessons-learned.md](references/lessons-learned.md)       |
| Test-change rules                            | [test-change-rules.md](references/test-change-rules.md)   |
