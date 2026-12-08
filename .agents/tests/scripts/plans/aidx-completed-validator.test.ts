import { expect, mock, test } from 'bun:test';
import * as realFs from 'node:fs/promises';
import * as realPath from 'node:path';
import realMatter from 'gray-matter';
import * as realDelta from '../../../scripts/plans/aidx-delta.js';
import type { CliContext } from '../../../utils/cli/context.js';
import * as realCli from '../../../utils/cli/index.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { FileSystem } from '../../../utils/filesystem.js';
import * as realFilesystem from '../../../utils/filesystem.js';
import * as realState from '../../../utils/plans/state.js';
import * as realSteps from '../../../utils/plans/steps.js';
import { stepLine, validPlan } from './plan-fixture.js';

// Importing the SUT as a module keeps its Bun.argv CLI dispatch inert; the run() tests inject
// read, stat, and the sidecar file system so the process filesystem and console are never touched,
// and every module the SUT imports is registered below before the dynamic import. The Date
// boundary is exercised for real but only over fixed fixture strings, so no live clock or fake
// time source is needed.
mock.module('node:fs/promises', () => realFs);
mock.module('node:path', () => realPath);
mock.module('gray-matter', () => ({ default: realMatter }));
mock.module('../utils/cli.js', () => realCli);
mock.module('./aidx-delta.js', () => realDelta);
mock.module('../../utils/filesystem.js', () => realFilesystem);
mock.module('../../utils/plans/state.js', () => realState);
mock.module('../../utils/plans/steps.js', () => realSteps);

const {
  AidxCompletedPlanValidationError,
  createCommand,
  validateAidxCompletedPlan: validateRaw,
} = await import('../../../scripts/plans/aidx-completed-validator.js');
const { recordCap, seedFromPlan, statePathFor } = await import('../../../utils/plans/state.js');
type Deps = NonNullable<Parameters<typeof createCommand>[0]>;

const planPath = '/workspace/.agents/plans/Users-demo/completed-plan.md';
const deltaPath = '/workspace/.agents/plans/Users-demo/completed-plan.delta.json';

const completedPlan = validPlan
  .replace('status: "pending"', 'status: "completed"')
  .replace('title: "Valid AIDP plan"', 'title: "Completed plan"')
  .replace('# Valid AIDP plan', '# Completed plan')
  .replaceAll('- [ ] S', '- [x] S')
  .replace('- [x] S3', '- [-] S3')
  .replace(/(- \[-\] S3 .*)$/mu, '$1 | Skipped: superseded by S2');

const issuesOf = (content: string, state = seedFromPlan(content)): string => {
  try {
    validateRaw(content, planPath, state);
  } catch (error) {
    return error instanceof AidxCompletedPlanValidationError
      ? error.issues.join('\n')
      : String(error);
  }
  return '';
};

// Most cases exercise plan shape, so the state is seeded from the exact content under test; the
// state-specific cases below pass an explicit state to validateRaw instead.
const validate = (content: string, path: string | undefined = planPath) =>
  validateRaw(content, path, seedFromPlan(content));

const validateWithoutPath = (content: string) =>
  validateRaw(content, undefined, seedFromPlan(content));

const deltaRecord = JSON.stringify({
  caps: [],
  deviations: [],
  plan: 'completed-plan.md',
  schemaVersion: 1,
  score: 0,
  steps: { completed: 4, planned: 5, skipped: 1 },
  unforeseen: 0,
});

const statFile = (async () => ({ isFile: () => true })) as unknown as Deps['checkStat'];

const readWith = (plan: string, delta: () => Promise<string>) =>
  (async (path: string) => (path === deltaPath ? delta() : plan)) as unknown as Deps['read'];

const runPlan = async (args: readonly string[], deps: Partial<Deps> = {}) => {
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

const sidecarSystem = (sidecar: string | undefined): FileSystem => ({
  exists: async (path) => sidecar !== undefined && path === statePathFor(planPath),
  mkdir: async () => undefined,
  readFile: async () => sidecar ?? '',
  rm: async () => undefined,
  writeFile: async () => undefined,
});

test('accepts a completed plan and returns completed/skipped counts', () => {
  expect(validate(completedPlan)).toEqual({
    completedSteps: 4,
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
    skippedSteps: 1,
    status: 'valid',
    title: 'Completed plan',
  });
});

test('rejects a plan whose status is not completed', () => {
  expect(() => validate(completedPlan.replace('status: "completed"', 'status: "pending"'))).toThrow(
    /status must be `completed`/u,
  );
});

test('rejects an unchecked workflow item', () => {
  expect(() => validate(completedPlan.replace('- [x] S1', '- [ ] S1'))).toThrow(/unchecked/u);
});

test('rejects a skipped step with no reason, an unknown mark, and a plan with no steps', () => {
  expect(issuesOf(completedPlan.replace(' | Skipped: superseded by S2', ''))).toContain(
    'must end with',
  );
  expect(issuesOf(completedPlan.replace(' | Skipped: superseded by S2', ' | Skipped:'))).toContain(
    'must end with',
  );
  expect(issuesOf(completedPlan.replace('- [x] S1', '- [~] S1'))).toContain(
    'unknown checkbox mark',
  );
  expect(issuesOf(completedPlan.replaceAll(/^- \[.\] S.*$/gmu, ''))).toContain(
    'must contain Markdown task items',
  );
});

test('rejects a step that is not in the structured grammar', () => {
  expect(issuesOf(completedPlan.replace(stepLine('S1', 'x'), '- [x] S1 | too | short'))).toContain(
    'expected 9 to 11 fields',
  );
});

test('rejects a truncated final RIGID OUTPUT SCHEMA section', () => {
  expect(() =>
    validate(
      completedPlan.replace(/## 6\. RIGID OUTPUT SCHEMA\n[\s\S]*$/u, '## 6. RIGID OUTPUT SCHEMA\n'),
    ),
  ).toThrow(/RIGID OUTPUT SCHEMA must contain content/u);
});

test('rejects a plan outside the canonical indexed plan route', () => {
  expect(() => validate(completedPlan, '/workspace/notes/plan.md')).toThrow(/\.agents\/plans/u);
});

test('rejects invalid frontmatter and heading drift', () => {
  expect(() =>
    validate(completedPlan.replace('created_at: "2026-08-09"', 'created_at: "2026-02-30"')),
  ).toThrow(/calendar/u);
  expect(() =>
    validate(completedPlan.replace('## 4. TOOL STRATEGY & FALLBACKS', '## 4. TOOL STRATEGY')),
  ).toThrow(AidxCompletedPlanValidationError);
});

test('requires the state sidecar', () => {
  expect(() => validateRaw(completedPlan, planPath, undefined)).toThrow(
    `requires the state sidecar at ${statePathFor(planPath)}`,
  );
  expect(() => validateRaw(completedPlan, undefined, undefined)).toThrow(
    /requires the state sidecar; run the plan/u,
  );
});

test('rejects a plan body that differs from the pinned hash but accepts checkbox changes', () => {
  const pinned = seedFromPlan(completedPlan);
  expect(issuesOf(completedPlan, pinned)).toBe('');
  expect(
    issuesOf(
      completedPlan.replace('deliver the approved change', 'deliver a different change'),
      pinned,
    ),
  ).toContain('differs from the hash pinned by the runner');
});

test('rejects a finished step with no receipt or legacy marker', () => {
  const state = seedFromPlan(completedPlan);
  const { S1: _removed, ...receipts } = state.receipts;
  expect(issuesOf(completedPlan, { ...state, receipts })).toBe(
    'S1 has no receipt or legacy marker in the state sidecar.',
  );
});

test('rejects a cap used above its planned value', () => {
  const state = recordCap(recordCap(seedFromPlan(completedPlan), 'reader', 10, 11), 'ok', 3, 3);
  expect(issuesOf(completedPlan, state)).toBe('Cap reader used 11 above its planned 10.');
});

test('runs the validator through its absolute-file command boundary', async () => {
  const read = readWith(completedPlan, async () => deltaRecord);
  const fileSystem = sidecarSystem(JSON.stringify(seedFromPlan(completedPlan)));
  const { code, envelope } = await runPlan([planPath], { checkStat: statFile, fileSystem, read });
  expect(code).toBe(0);
  expect(envelope.data.status).toBe('valid');
});

test('rejects a completed plan with no sidecar or an unreadable sidecar', async () => {
  const read = readWith(completedPlan, async () => deltaRecord);
  const missing = await runPlan([planPath], {
    checkStat: statFile,
    fileSystem: sidecarSystem(undefined),
    read,
  });
  expect(missing.code).toBe(1);
  expect(missing.envelope.diagnostics[0]).toContain('requires the state sidecar');
  const broken = await runPlan([planPath], {
    checkStat: statFile,
    fileSystem: sidecarSystem('{oops'),
    read,
  });
  expect(broken.envelope.diagnostics[0]).toContain('State sidecar is unreadable');
});

test('rejects invalid command arguments and non-file paths', async () => {
  expect((await runPlan([])).code).toBe(2);
  expect((await runPlan(['relative.md'])).code).toBe(2);
  const read = (async () => completedPlan) as unknown as Deps['read'];
  const checkStat = (async () => ({ isFile: () => false })) as unknown as Deps['checkStat'];
  const { code, envelope } = await runPlan([planPath], { checkStat, read });
  expect(code).toBe(1);
  expect(envelope.diagnostics[0]).toContain('not a regular file');
});

test('rejects a non-string frontmatter field', () => {
  expect(() =>
    validate(completedPlan.replace('created_at: "2026-08-09"', 'created_at: 20260809')),
  ).toThrow(/created_at must be a non-empty string/u);
});

test('rejects a required section holding an unresolved placeholder', () => {
  expect(() =>
    validate(
      completedPlan.replace(
        '- Primary method: repository inspection;',
        '- Primary method: inspection; fallback: TBD;',
      ),
    ),
  ).toThrow(/TOOL STRATEGY & FALLBACKS contains an unresolved placeholder/u);
});

test('rejects a body with zero H1 headings', () => {
  expect(() => validate(completedPlan.replace('# Completed plan\n\n', ''))).toThrow(
    /exactly one H1/u,
  );
});

test('rejects a body with two H1 headings', () => {
  expect(() => validateWithoutPath(`${completedPlan}\n# Duplicate H1\n`)).toThrow(/found 2/u);
});

test('rejects an H1 that differs from the frontmatter title', () => {
  expect(() => validate(completedPlan.replace('# Completed plan', '# Drifted plan'))).toThrow(
    /must equal the frontmatter title/u,
  );
});

test('rejects a plan path routed under a different index directory', () => {
  expect(() => validate(completedPlan, '/workspace/.agents/plans/other-index/plan.md')).toThrow(
    /matching \.agents\/plans/u,
  );
});

test('rejects an unsafe repo_search_index segment', () => {
  expect(() =>
    validate(
      completedPlan.replace('repo_search_index: "Users-demo"', 'repo_search_index: "bad index"'),
    ),
  ).toThrow(/one safe path segment/u);
});

test('rejects a plan file placed directly inside the plans directory', () => {
  expect(() => validate(completedPlan, '/workspace/.agents/plans/plan.md')).toThrow(
    /one named plan file/u,
  );
});

test('rejects a created_at value without the YYYY-MM-DD format', () => {
  expect(() =>
    validate(completedPlan.replace('created_at: "2026-08-09"', 'created_at: "Sept 1, 2026"')),
  ).toThrow(/must use YYYY-MM-DD/u);
});

test('rejects a frontmatter key set that is not exactly the five required keys', () => {
  expect(() => validateWithoutPath(completedPlan.replace('status: "completed"\n', ''))).toThrow(
    /Frontmatter must contain exactly/u,
  );
});

test('rejects a title holding an unresolved placeholder token', () => {
  expect(() =>
    validate(
      completedPlan
        .replace('title: "Completed plan"', 'title: "Completed TODO plan"')
        .replace('# Completed plan', '# Completed TODO plan'),
    ),
  ).toThrow(/title contains an unresolved placeholder/u);
});

test('rejects plan frontmatter that is not valid YAML', () => {
  expect(() =>
    validateRaw('---\ntitle: [unclosed\n---\n\n# Broken plan\n', undefined, undefined),
  ).toThrow(/valid YAML/u);
});

test('accepts schema placeholder tokens in the RIGID OUTPUT SCHEMA section', () => {
  expect(() =>
    validate(
      completedPlan.replace(
        '- Required labels are emitted in order with fixed delimiters and format.',
        '- Receipt rows look like COMMANDS: <command> -> exit status; COVERAGE: <file>: percentages.',
      ),
    ),
  ).not.toThrow();
});

test('rejects a completed plan whose sibling delta record is missing', async () => {
  const read = readWith(completedPlan, async () => {
    throw new Error('ENOENT');
  });
  const fileSystem = sidecarSystem(JSON.stringify(seedFromPlan(completedPlan)));
  const { code, envelope } = await runPlan([planPath], { checkStat: statFile, fileSystem, read });
  expect(code).toBe(1);
  expect(envelope.diagnostics[0]).toMatch(
    /requires a valid delta record at \/workspace\/\.agents\/plans\/Users-demo\/completed-plan\.delta\.json: ENOENT/u,
  );
});

test('rejects a completed plan whose delta record is malformed', async () => {
  const read = readWith(completedPlan, async () => '{oops');
  const fileSystem = sidecarSystem(JSON.stringify(seedFromPlan(completedPlan)));
  const { code, envelope } = await runPlan([planPath], { checkStat: statFile, fileSystem, read });
  expect(code).toBe(1);
  expect(envelope.diagnostics[0]).toMatch(/requires a valid delta record.*valid JSON/su);
});

test('reports a non-Error delta read failure', async () => {
  const read = readWith(completedPlan, () => Promise.reject('denied'));
  const fileSystem = sidecarSystem(JSON.stringify(seedFromPlan(completedPlan)));
  const { envelope } = await runPlan([planPath], { checkStat: statFile, fileSystem, read });
  expect(envelope.diagnostics[0]).toMatch(/: denied/u);
});
