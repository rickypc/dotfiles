---
name: frontend
description: >-
  Use for the look, behavior and React code of a user-facing web UI, never for Vue, Svelte or
  Angular. Design work decides how a screen looks and reacts: layout, typography, color, spacing,
  hierarchy, states, focus, responsive behavior and accessibility, comparing two or three options
  for the user to approve before anything is built. React work builds or fixes the approved screen
  in React or React Native: components, hooks, useEffect, state, tsx and jsx, lists and navigation,
  React Native screens, async races and re-renders, written with pure render, one owner per state,
  cleanup, accessible markup and tests of what the user sees. It also reviews a UI or a React
  component. Not for the wording of the copy or for browser regression tests.
argument-hint: <ui-brief-or-react-scope> <affected-screens> <design-system> <acceptance-criteria>
---

# Frontend

## 1. Role & Scope

This skill owns a user-facing web UI from its visual direction to its React or React Native code.
Design comes first: no code is written until the definition is critiqued and the user approves it.
Implementation then follows the approved design and does not silently change it. Meaningful product
copy belongs to `/content-writer`, retained browser tests to `/playwright-test-generator`, and
JavaScript or TypeScript unit tests to `/bun-test-generator`. Other frameworks such as Vue, Svelte
and Angular are out of scope.

## 2. Usage

```text
/frontend <ui-brief-or-react-scope> <affected-screens> <design-system> <acceptance-criteria> # define, review or implement a UI
```

Required: the UI brief or the React scope, the affected screens or flows, the design-system
constraints, and the acceptance criteria. A request to implement needs the approved design.

## 3. Immutable Operational Rules

- Define before building. A new, redesigned or refreshed UI gets a definition of hierarchy, states,
  keyboard and focus behavior, responsive behavior, accessibility and reduced motion, with two or
  three approaches and a recommendation. Ask one question at a time and only about open decisions.
- Do not hand off until the complete definition is critiqued and has user approval. A change to
  behavior only, with no visual or interaction change, needs no design pass.
- Treat the approved design system as a constraint. Use real brand assets, and never replace them
  with invented icons or placeholder identity.
- Implement only in React or React Native. Keep render pure, give each state value one owner, treat
  asynchronous work as a state machine, pair every effect with cleanup, and treat external data as
  untrusted at the boundary.
- Prefer semantic elements and platform accessibility APIs. Test user-visible outcomes and failure
  paths, and measure before claiming a performance gain.
- Stop when approval, platform behavior, content or proof ownership is unresolved. Never claim a
  result a receipt does not show.

## 4. Input & Context Schema

- **Required:** the UI brief or React scope, affected screens or flows, design-system constraints,
  real content, audience and product job, and acceptance criteria.
- **Optional:** supplied references, the approved definition, finalized copy, browser or device
  proof, platform constraints and an existing test gate.
- **Unknown:** missing purpose, constraints, success criteria, approval, target platform or proof
  boundary is a stop. Ask the smallest question that resolves it and do not invent product meaning.

## 5. Ordered Execution Chain

```text
brief and context -> design direction -> state and accessibility definition
                  -> critique -> user approval -> React implementation -> tests and proof
```

1. **Define:** classify the target (an existing rendered UI, a new target in a codebase, or a new UI
   with no codebase), capture the current baseline, propose and compare directions, and specify the
   states. Details are in the design reference.
2. **Approve:** critique the definition against each acceptance criterion and obtain user approval.
3. **Implement:** build the smallest coherent change in React or React Native, with state ownership,
   cleanup, accessibility and security as the React reference describes.
4. **Prove:** run the project's focused tests and the relevant browser or device proof, and map the
   results to the acceptance criteria.

## 6. Output & Completion Contract

A design pass returns the accepted visual direction, hierarchy, content contract, state inventory,
responsive and accessibility behavior, acceptance mapping and the approval receipt. An
implementation returns the changed code, traceable accepted design and content, state ownership,
cleanup, and project-appropriate test proof; the configured project gate decides completion.
Failure names the exact missing approval, platform, state, security, accessibility, race, test or
gate gap. Do not hand off an unapproved definition or hide a limitation.

## 7. Evaluation Anchors

- **Canonical:** two or three directions are compared and one is recommended; the approved design is
  then built in React with each state owned once and proved by tests of what the user sees.
- **Boundary:** a behavior-only change, a Vue or other framework target, missing real content,
  missing approval, stale asynchronous work, unsafe data sinks or missing platform proof stops it.
- **Challenge:** each decision is tied to an acceptance criterion and observable browser proof, and
  the work waits for user approval before implementation.
- **Independent verifier:** the critique record, approval receipt, focused tests, static checks and
  the project final gate independently verify closure.

## 8. Where to read more

| You need                                                                       | Read                                                          |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Direction, states, accessibility, critique, the ownership handoff table        | [design-direction.md](references/design-direction.md)         |
| React and React Native state, effects, security, transitions, testing evidence | [react-implementation.md](references/react-implementation.md) |
