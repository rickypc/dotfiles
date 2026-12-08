import { expect, mock, test } from 'bun:test';
import * as realFs from 'node:fs/promises';
import * as realPath from 'node:path';
import realMatter from 'gray-matter';
import * as realConsistency from '../../../scripts/plans/aidp-consistency.js';
import type { CliContext } from '../../../utils/cli/context.js';
import * as realCli from '../../../utils/cli/index.js';
import { runCommand } from '../../../utils/cli/index.js';
import * as realSteps from '../../../utils/plans/steps.js';
import { planPath, stepLine, validPlan } from './plan-fixture.js';

// Importing the SUT as a module keeps its Bun.argv CLI dispatch inert; the run() tests inject
// read and stat so the process filesystem and console are never touched, and every module the SUT
// imports is registered below before the dynamic import. The Date boundary is exercised for real
// but only over fixed fixture strings, so no live clock or fake time source is needed.
mock.module('node:fs/promises', () => realFs);
mock.module('node:path', () => realPath);
mock.module('gray-matter', () => ({ default: realMatter }));
mock.module('../utils/cli.js', () => realCli);
mock.module('./aidp-consistency.js', () => realConsistency);
mock.module('../../utils/plans/steps.js', () => realSteps);

const { AIDP_PLAN_TEMPLATE, AidpPlanValidationError, createCommand, validateAidpPlan } =
  await import('../../../scripts/plans/aidp-validator.js');
type Deps = NonNullable<Parameters<typeof createCommand>[0]>;

const issuesOf = (content: string, options?: { readonly resume?: boolean }): string => {
  try {
    validateAidpPlan(content, planPath, options);
  } catch (error) {
    return error instanceof AidpPlanValidationError ? error.issues.join('\n') : String(error);
  }
  return '';
};

const runPlan = async (args: readonly string[], deps: Deps = {}) => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => out.push(message),
  };
  const code = await runCommand(createCommand(deps), args, context);
  return { code, envelope: out[0] === undefined ? undefined : JSON.parse(out[0]) };
};

const s1 = stepLine('S1', ' ');
const s2 = stepLine('S2', ' ', {
  cmd: 'skill /bun-test-generator utils/parser.ts all',
  dep: 'S1',
  expect: 'observed: tests pass',
  target: 'utils/parser.ts',
});

test('accepts a complete AIDP plan and returns a compact receipt', () => {
  expect(validateAidpPlan(validPlan, planPath)).toEqual({
    headings: [
      '1. TARGET DIRECTIVES',
      '2. VARIABLE DEFINITION MATRIX',
      '3. CHRONOLOGICAL WORKFLOW',
      '4. TOOL STRATEGY & FALLBACKS',
      '5. SYSTEMATIC VERIFICATION CHECKLIST',
      '6. RIGID OUTPUT SCHEMA',
    ],
    planPath,
    repoSearchIndex: 'Users-demo',
    status: 'valid',
    title: 'Valid AIDP plan',
  });
});

test('accepts a plan without a path', () => {
  expect(validateAidpPlan(validPlan).planPath).toBeUndefined();
});

test('rejects frontmatter drift, index mismatch, and invalid dates', () => {
  expect(() =>
    validateAidpPlan(
      validPlan
        .replace('repo_search_index: "Users-demo"', 'repo_search_index: "Other"')
        .replace('created_at: "2026-08-09"', 'created_at: "2026-02-30"')
        .replace('status: "pending"', 'extra: "unexpected"\nstatus: "pending"'),
      planPath,
    ),
  ).toThrow(/exactly|calendar|matching/u);
});

test('rejects heading drift, empty sections, and unresolved placeholders', () => {
  expect(() =>
    validateAidpPlan(
      validPlan
        .replace('## 4. TOOL STRATEGY & FALLBACKS', '## 4. TOOL STRATEGY')
        .replace('the parser module only', '[the parser module]'),
      planPath,
    ),
  ).toThrow(AidpPlanValidationError);
});

test('rejects an unresolved template token', () => {
  expect(issuesOf(validPlan.replace('the parser module only', '{{scope}}'))).toContain(
    'unresolved placeholder',
  );
});

test.each([
  [
    'a missing field',
    s1.replace(' | exit 0 | dirty tree', ' | dirty tree'),
    'expected 9 to 11 fields',
  ],
  ['an empty field', s1.replace('read the baseline', ''), 'field Do is empty'],
  ['a bad Cmd kind', s1.replace('run git status', 'execute git status'), 'Cmd must start with'],
  ['a bad Expect', s1.replace('exit 0', 'fine'), 'Expect of a run step'],
  ['an allowlist violation', s1.replace('run git status', 'run rm -rf x'), 'not allowlisted'],
  ['an unresolved Dep', s1.replace('| none', '| S7'), 'Dep S7 does not name an earlier step'],
  ['a bad Maps entry', s1.replace('| R-1 |', '| X-1 |'), 'Maps entry X-1'],
])('rejects a step with %s', (_name, replacement, reason) => {
  expect(issuesOf(validPlan.replace(s1, replacement))).toContain(reason);
});

test('rejects duplicate and descending step ids', () => {
  expect(issuesOf(validPlan.replace(s2, stepLine('S1', ' ', { dep: 'none' })))).toContain(
    'does not ascend',
  );
});

test('rejects a manual step that targets a code file but accepts a manual doc step', () => {
  const manual = (target: string) =>
    validPlan.replace(
      s2,
      stepLine('S2', ' ', { cmd: 'manual read it', dep: 'S1', expect: 'observed: read', target }),
    );
  expect(issuesOf(manual('utils/parser.ts'))).toContain('code-file Target needs a run');
  expect(issuesOf(manual('notes.md'))).toBe('');
});

test('rejects a plan whose steps are not all unchecked unless resuming', () => {
  const partly = validPlan
    .replace(s1, stepLine('S1', 'x'))
    .replace(
      s2,
      `${stepLine('S2', '-', { cmd: 'skill /x', dep: 'S1', expect: 'observed: no' })} | Skipped: not needed`,
    );
  expect(issuesOf(partly)).toContain('a pending plan may hold only [ ] steps');
  expect(issuesOf(partly, { resume: true })).toBe('');
});

test('rejects an unknown checkbox mark and a skipped step without a reason even when resuming', () => {
  expect(issuesOf(validPlan.replace(s1, stepLine('S1', '~')), { resume: true })).toContain(
    'unknown checkbox mark',
  );
  expect(issuesOf(validPlan.replace(s1, stepLine('S1', '-')), { resume: true })).toContain(
    'must end with',
  );
});

test('requires a step in each phase in resume mode as well', () => {
  const emptyPhase = validPlan.replace(
    '## 4. TOOL STRATEGY & FALLBACKS',
    '### Phase 3 - Deliver\n\nPhase inputs: the change. Completion criteria: done. Resume point: closeout. Deliverable: report.\n\n## 4. TOOL STRATEGY & FALLBACKS',
  );
  expect(issuesOf(emptyPhase, { resume: true })).toContain(
    'phase 3 must contain at least one `- [ ]`',
  );
});

test('rejects a plan without an evidence record or bounded execution rules', () => {
  expect(() =>
    validateAidpPlan(validPlan.replace('**Evidence record**', '**Findings**'), planPath),
  ).toThrow(/must state Evidence record/u);
  expect(() =>
    validateAidpPlan(validPlan.replace('**Bounded execution rules**', '**Limits**'), planPath),
  ).toThrow(/must state Bounded execution rules/u);
  expect(() =>
    validateAidpPlan(
      validPlan.replace('Repair-attempt cap per step: three, then escalate; ', ''),
      planPath,
    ),
  ).toThrow(/must state attempt or attempts/u);
});

test('rejects workflow lines that are not task items', () => {
  expect(issuesOf(validPlan.replaceAll('- [ ] S', '1. S'))).toContain('may contain only');
  expect(issuesOf(validPlan.replaceAll('- [ ] S', '1. S'))).toContain('must contain steps');
});

test('rejects a workflow without phase blocks', () => {
  const phaseless = validPlan.replace(/^### Phase \d+ - .+\n\nPhase inputs: .+\n\n/gmu, '');
  expect(() => validateAidpPlan(phaseless, planPath)).toThrow(/must decompose/u);
});

test('rejects a phase block that omits the resume point', () => {
  const noResume = validPlan.replace(
    ' Resume point: checkpoint names the next step. Deliverable: a baseline.',
    ' Deliverable: a baseline.',
  );
  expect(() => validateAidpPlan(noResume, planPath)).toThrow(/phase 1 must state resume/u);
});

test('rejects a task item outside every phase block', () => {
  const strayStep = validPlan.replace(
    '### Phase 1 - Preflight',
    `${stepLine('S1', ' ')}\n\n### Phase 1 - Preflight`,
  );
  expect(() => validateAidpPlan(strayStep, planPath)).toThrow(
    /not before the first phase heading/u,
  );
});

test('rejects phase numbering that does not ascend from 1', () => {
  const renumbered = validPlan.replace('### Phase 1 - Preflight', '### Phase 2 - Preflight');
  expect(() => validateAidpPlan(renumbered, planPath)).toThrow(/ascend from 1/u);
});

test('rejects a phase block with no unchecked step', () => {
  const emptyPhase = validPlan.replace(
    '## 4. TOOL STRATEGY & FALLBACKS',
    '### Phase 3 - Deliver\n\nPhase inputs: the applied change. Completion criteria: the final gate passes. Resume point: closeout recorded. Deliverable: report.\n\n## 4. TOOL STRATEGY & FALLBACKS',
  );
  expect(() => validateAidpPlan(emptyPhase, planPath)).toThrow(
    /phase 3 must contain at least one unchecked/u,
  );
});

test('rejects a plan outside the canonical indexed plan route', () => {
  expect(() => validateAidpPlan(validPlan, '/workspace/notes/plan.md')).toThrow(/\.agents\/plans/u);
});

test('rejects a plan whose document H1 differs from the frontmatter title', () => {
  expect(() =>
    validateAidpPlan(validPlan.replace('# Valid AIDP plan', '# Different title'), planPath),
  ).toThrow(/H1/u);
});

test('rejects a plan with no document H1', () => {
  expect(() => validateAidpPlan(validPlan.replace('# Valid AIDP plan\n\n', ''), planPath)).toThrow(
    /H1/u,
  );
});

test('rejects an assumption phrase without a marker on the same or next line', () => {
  const probe = (text: string) => validPlan.replace('read the baseline', text);
  expect(issuesOf(probe('likely satisfies the objective'))).toContain('unflagged assumption');
  expect(issuesOf(probe('likely satisfies the objective, evidence: a run'))).toBe('');
  expect(
    issuesOf(
      validPlan.replace(
        '- optional_note - type: string; optional; source: user decision.',
        '- optional_note - type: string; optional; likely a string.\n  assumption: confirmed by the owner.',
      ),
    ),
  ).toBe('');
  expect(
    issuesOf(
      validPlan.replace(
        '- optional_note - type: string; optional; source: user decision.',
        '- optional_note - type: string; optional; likely a string.\n\nassumption: too far away.',
      ),
    ),
  ).toContain('unflagged assumption');
});

test('rejects a step asserting a user decision without a marker or Decision field', () => {
  const claim = s1.replace('no changes', 'the user authorized the change');
  expect(issuesOf(validPlan.replace(s1, claim))).toContain('asserts a user decision');
  expect(
    issuesOf(
      validPlan.replace(s1, claim.replace('the user authorized', 'decision: the user authorized')),
    ),
  ).toBe('');
  expect(issuesOf(validPlan.replace(s1, `${claim} | AIDX | decision recorded by the owner`))).toBe(
    '',
  );
});

test('runs the validator through its absolute-file command boundary', async () => {
  const read = (async () => validPlan) as unknown as Deps['read'];
  const checkStat = (async () => ({ isFile: () => true })) as unknown as Deps['checkStat'];
  const { code, envelope } = await runPlan([planPath], { checkStat, read });
  expect(code).toBe(0);
  expect(envelope.data.status).toBe('valid');
  expect(envelope.command).toBe('scripts/plans/aidp-validator.ts validate');
});

test('passes --resume to the validator through the command boundary', async () => {
  const partly = validPlan.replace(s1, stepLine('S1', 'x'));
  const read = (async () => partly) as unknown as Deps['read'];
  const checkStat = (async () => ({ isFile: () => true })) as unknown as Deps['checkStat'];
  expect((await runPlan([planPath], { checkStat, read })).code).toBe(1);
  expect((await runPlan(['--resume', planPath], { checkStat, read })).code).toBe(0);
});

test('rejects invalid command arguments and non-file paths', async () => {
  expect((await runPlan([])).code).toBe(2);
  expect((await runPlan(['relative.md'])).code).toBe(2);
  const read = (async () => validPlan) as unknown as Deps['read'];
  const checkStat = (async () => ({ isFile: () => false })) as unknown as Deps['checkStat'];
  const { code, envelope } = await runPlan([planPath], { checkStat, read });
  expect(code).toBe(1);
  expect(envelope.diagnostics[0]).toContain('not a regular file');
});

test('prints the template and validates it clean once its placeholders are filled', async () => {
  const { code, envelope } = await runPlan(['template']);
  expect(code).toBe(0);
  expect(envelope.data).toBe(`${AIDP_PLAN_TEMPLATE.join('\n')}\n`);
  expect(issuesOf(envelope.data)).toContain('unresolved placeholder');
  const filled = (envelope.data as string)
    .replace('"{{index}}"', '"Users-demo"')
    .replaceAll('"{{date}}"', '"2026-08-09"')
    .replace(/\{\{([^}]+)\}\}/gu, '$1');
  expect(issuesOf(filled)).toBe('');
});

test('prints the template as plain text', async () => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => out.push(message),
  };
  await runCommand(createCommand(), ['template', '--format', 'text'], context);
  expect(out[0]).toContain('## 1. TARGET DIRECTIVES');
});

test('rejects a non-string frontmatter field', () => {
  expect(() =>
    validateAidpPlan(
      validPlan.replace('created_at: "2026-08-09"', 'created_at: 20260809'),
      planPath,
    ),
  ).toThrow(/created_at must be a non-empty string/u);
});

test('rejects a body with two H1 headings', () => {
  expect(() => validateAidpPlan(`${validPlan}\n# Duplicate H1\n`, planPath)).toThrow(/found 2/u);
});

test('rejects an unsafe repo_search_index segment', () => {
  expect(() =>
    validateAidpPlan(
      validPlan.replace('repo_search_index: "Users-demo"', 'repo_search_index: "bad index"'),
      planPath,
    ),
  ).toThrow(/one safe path segment/u);
});

test('rejects a plan file placed directly inside the plans directory', () => {
  expect(() => validateAidpPlan(validPlan, '/workspace/.agents/plans/plan.md')).toThrow(
    /one named plan file/u,
  );
});

test('rejects a variable definition matrix with no item or table row', () => {
  expect(() =>
    validateAidpPlan(
      validPlan.replace(
        '- target_path - type: absolute path; required; source: repository evidence.\n- optional_note - type: string; optional; source: user decision.\n',
        '',
      ),
      planPath,
    ),
  ).toThrow(/VARIABLE DEFINITION MATRIX must contain at least one item or table row/u);
});

test('rejects a verification checklist with no check', () => {
  expect(() =>
    validateAidpPlan(
      validPlan.replace(/- Objective: R-1[\s\S]*?S5 failing stops the plan\.\n/u, ''),
      planPath,
    ),
  ).toThrow(/SYSTEMATIC VERIFICATION CHECKLIST must contain at least one check/u);
});

test('rejects a created_at value without the YYYY-MM-DD format', () => {
  expect(() =>
    validateAidpPlan(
      validPlan.replace('created_at: "2026-08-09"', 'created_at: "Sept 1, 2026"'),
      planPath,
    ),
  ).toThrow(/must use YYYY-MM-DD/u);
});

test('rejects an invalid status value', () => {
  expect(() =>
    validateAidpPlan(validPlan.replace('status: "pending"', 'status: "archived"'), planPath),
  ).toThrow(/status must be draft, pending, blocked, in-progress, complete, or completed/u);
});

test('rejects a title holding an unresolved placeholder token', () => {
  expect(() =>
    validateAidpPlan(
      validPlan
        .replace('title: "Valid AIDP plan"', 'title: "Valid TODO plan"')
        .replace('# Valid AIDP plan', '# Valid TODO plan'),
      planPath,
    ),
  ).toThrow(/title contains an unresolved placeholder/u);
});

test('rejects plan frontmatter that is not valid YAML', () => {
  // Distinct content per suite: gray-matter caches unparsed results by content, so a throwing
  // parse in another suite must not poison this fixture's parse.
  expect(() =>
    validateAidpPlan('---\ntitle: [unclosed, extra\n---\n\n# Broken aidp plan\n'),
  ).toThrow(/valid YAML/u);
});

test('blocks the handoff with a consistency finding alongside the structural findings', () => {
  const contradictory = validPlan
    .replace(
      '## 2. VARIABLE DEFINITION MATRIX',
      'Cap: 2 x 3 = 7.\n\n## 2. VARIABLE DEFINITION MATRIX',
    )
    .replace(
      ' Resume point: checkpoint names the next step. Deliverable: a baseline.',
      ' Deliverable: a baseline.',
    );
  expect(() => validateAidpPlan(contradictory, planPath)).toThrow(
    /phase 1 must state resume[\s\S]*Cap arithmetic 2 x 3 = 7 is wrong/u,
  );
});
