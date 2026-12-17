# Skill Manager contract

The full rules, inputs, chain and completion contract of `/skill-manager`. The short document
[SKILL.md](../SKILL.md) points here.

## 1. Rules

- Preserve one owner for each policy decision, command, information path, router and completion
  gate. Skill Manager governs the file lifecycle; it does not replace the file's policy owner.
- Resolve the active instruction chain from runtime and repository evidence before editing. An
  `AGENTS*.md` filename alone does not prove that the file is active. Follow explicit lane and path
  exclusions; never use an inactive file as a workaround.
- A child policy extends its applicable parent and preserves precedence, ownership and unrelated
  user changes. Never replace the parent, invent missing authority or edit beyond authorized scope.
- Keep the target document's existing format and governing requirements. Apply the seven-section
  contract only to Agent Skill `SKILL.md` files; do not force instruction files into the skill
  template.
- Every instruction document edit happens only inside one guard transaction (`md-guard begin`, then
  `md-guard finalize`), and the measurement that follows decides whether the edit stays. No
  instruction file is edited outside that supervision, and a lint repair never rewrites one.
- Instruction documents carry current state only. Replace the stale statement with the current one;
  never record what a rule, path or owner was before, and never carry a migration narrative into an
  instruction. The task log and the knowledge base hold history, never an instruction document.
- Suppression rule: `// biome-ignore lint/security/noSecrets -` is the only suppression permitted in
  the tree. Any other suppression is itself a finding: remove it and repair the hidden finding by
  restructuring the code, never by re-suppressing it.

## 2. Inputs

- **Required:** the requested lifecycle operation, the exact absolute target path or static root,
  the artifact type, the applicable policy owner and the proof needed to close the change. Skill
  changes also require the cases, trigger queries and comprehension probes.
- **Optional:** additional static roots, a skill selector, a candidate text, a removal manifest.
- **Context:** active parent and child instructions, runtime file precedence, linked durable prose,
  package resources, consumers, ignore rules, user changes and configured gates.
- **Unknowns:** missing authority, active-path resolution, source, probe set or completion proof;
  invalid scope; a stale link; a missing resource is a stop. Ask only for the missing fact that
  changes scope or correctness. Do not invent a score, provider, credential, source or evidence.
- **Skill migration:** record a content-ownership map before rewriting. Every retained block belongs
  to one of the seven sections or a linked reference; obsolete blocks are removed. A block that fits
  no section goes to a linked reference, never a new section.
- **Instruction maintenance:** record which files are active, their parent and child relationships
  and why each is in scope. Do not infer applicability from a filename or edit an excluded lane.
  For a global `.agents` review, read `.agents/.gitignore` first. Exclude every ignored path and
  machine-local runtime or coverage state; include every applicable declared non-ignored static
  path, including project, coding-assistant and runtime-selected override roots. Verify that each
  existing child policy extends its available parent. Keep reusable guidance placeholder-based; put
  concrete paths only in the corresponding local policy.

## 3. Ordered chain

```text
request -> artifact and active owner -> baseline -> guarded edit -> validate
        -> measure and check -> keep or undo -> final gate -> closeout
```

1. **Resolve:** identify the exact artifact and operation. For a no-edit pass over durable Markdown
   run `md-guard guard <absolute-markdown-path>` before reading and require its `guarded` receipt.
   For an instruction, establish the active file, its owner, parent chain, exclusions and consumers.
   For a skill, resolve its package, linked local prose, static roots, consumers and ignore scope.
2. **Baseline:** preserve existing user changes. Run `measure baseline <skill>` and keep the output.
   For an instruction, capture the authority chain and the exact rule being changed.
3. **Guard and edit:** follow [guarded-edit.md](guarded-edit.md). For a skill, map ownership and
   rewrite the full source in place as one cohesive seven-section document: invocation grammar in
   `Usage`, routing with its owner, long contracts in a linked reference behind a phonebook table.
4. **Validate:** run `bun scripts/validate/skills.ts` and `bun scripts/validate/instruction-size.ts`;
   require a clean result for packages, cases, query sets, local links and size.
5. **Measure:** run `measure <label> <skill>` once for the batch of edits, then `check`. A
   description or body change that affects routing is judged by the trigger signal against
   `corpus/skills/<skill>/trigger-queries.json`. See [training.md](training.md).
6. **Keep or undo:** keep the edit only when `check` passes and a signal improved or the tokens
   fell. Otherwise restore the guard backup and try one different change. Allow up to five attempts,
   then report the blocker.
7. **Finalize:** check frontmatter, structure, links, resources and policy inheritance, then run the
   configured final gate once (`finalGate` in `aidx.json`, otherwise `bun run test`). If a project
   gate returns a non-blocked action packet, apply its validated action groups through the explicit
   apply route owned by that command, verify the allowed paths and forbidden actions, then rerun the
   identical gate. A missing, blocked, ambiguous or unsafe packet is a repair stop.

## 4. Completion

Return the changed files, the active package and policy chain, the guard receipts, the measurements
before and after, the links and resources checked, the owner review, the gate and the limits.
Include skill cohesion and, for instructions, inheritance and preserved user edits. Report exact
failures, owners, missing resources, stale links and gate output. A score or partial pass never
closes work.

## 5. Anchors

- **Canonical:** a skill update is one cohesive seven-section rewrite behind one guard transaction,
  measured before and after, validated, and closed with the configured gate.
- **Instruction lifecycle:** policies share owner, evidence, guard and closeout rules while
  retaining their format and authority.
- **Boundary:** a wrong owner, an inactive target, broken inheritance, changed user work, a weakened
  case, a broken link, a missing resource, a worse measurement kept or a failed gate stops closure.
  Seven headings alone prove no cohesion.
