import { describe, expect, mock, test } from 'bun:test';
import * as realCrypto from 'node:crypto';

mock.module('node:crypto', () => realCrypto);

const {
  agentsRootOf,
  commandIssues,
  expectIssues,
  flipCheckbox,
  normalizedBodyHash,
  parseRunExpect,
  parseStepLine,
  parseWorkflowSteps,
  tokenize,
} = await import('../../../utils/plans/steps.js');

const FIELDS = [
  'a.ts',
  'edit it',
  'need',
  'nothing',
  'run bun test tests/a.test.ts',
  'exit 0',
  'red',
  'R-1',
  'none',
];

const line = (id: string, overrides: Readonly<Record<number, string>> = {}, mark = ' '): string =>
  `- [${mark}] ${id} | ${FIELDS.map((field, index) => overrides[index] ?? field).join(' | ')}`;

describe('tokenize', () => {
  test('splits on whitespace and keeps a double-quoted argument whole', () => {
    expect(tokenize('bun scripts/a.ts "two words" x')).toEqual([
      'bun',
      'scripts/a.ts',
      'two words',
      'x',
    ]);
  });

  test.each([
    'bun a; rm b',
    'bun a | cat',
    'bun a && b',
    'bun a > out',
    'bun $HOME',
    'bun `x`',
    "bun 'x'",
    'bun a\nb',
    'bun (x)',
    'bun *',
  ])('rejects the shell metacharacter in %p', (text) => {
    expect(tokenize(text)).toBeUndefined();
  });

  test('rejects an unbalanced quote', () => {
    expect(tokenize('bun "abc')).toBeUndefined();
  });
});

describe('commandIssues', () => {
  const root = '/agents';

  test.each([
    'bun scripts/plans/aidx-step.ts next /x.md',
    'bun /agents/scripts/plans/aidx-step.ts next',
    'bun run test',
    'bun test',
    'bun test tests/a.test.ts tests/b.test.ts',
    'git status',
    'git diff --stat',
    'git show HEAD:a.ts',
  ])('accepts %p', (text) => {
    expect(commandIssues(text, root)).toEqual([]);
  });

  test.each([
    ['', 'not allowlisted'],
    ['rm -rf x', 'not allowlisted'],
    ['bun run build', 'only the test script'],
    ['bun run test --watch', 'only the test script'],
    ['bun test --coverage', 'only paths'],
    ['bun test ../x.test.ts', 'only paths'],
    ['bun', 'bun runs only'],
    ['bun other/x.ts', 'bun runs only'],
    ['bun scripts/x.js', 'bun runs only'],
    ['bun scripts/../x.ts', 'bun runs only'],
    ['bun /other/scripts/x.ts', 'bun runs only'],
    ['git push', 'git allows only'],
    ['git', 'git allows only'],
    ['git diff --output=x', 'not allowed'],
    ['git log -c', 'not allowed'],
    ['bun scripts/x.ts; ls', 'metacharacter'],
  ])('rejects %p', (text, reason) => {
    expect(commandIssues(text, root).join(' ')).toContain(reason);
  });

  test('rejects an absolute script when no agents root is given', () => {
    expect(commandIssues('bun /agents/scripts/x.ts')).not.toEqual([]);
  });
});

describe('parseRunExpect and expectIssues', () => {
  test('parses exit and clauses', () => {
    expect(parseRunExpect('exit 1; out has "a b"; out lacks "c"; out has "d"')).toEqual({
      exit: 1,
      has: ['a b', 'd'],
      lacks: ['c'],
    });
    expect(parseRunExpect('exit 0')).toEqual({ exit: 0, has: [], lacks: [] });
  });

  test.each(['', 'exit', 'exit 0 out has "x"', 'exit 0; out has x', 'ok'])(
    'rejects %p for a run step',
    (text) => {
      expect(parseRunExpect(text)).toBeUndefined();
      expect(expectIssues('run', text)).toHaveLength(1);
    },
  );

  test('accepts an observed expectation for non-run kinds only', () => {
    expect(expectIssues('manual', 'observed: file exists')).toEqual([]);
    expect(expectIssues('skill', 'observed:')).toHaveLength(1);
    expect(expectIssues('user-run', 'exit 0')).toHaveLength(1);
    expect(expectIssues('run', 'exit 0')).toEqual([]);
  });
});

describe('parseStepLine', () => {
  test('parses a complete step with optional fields', () => {
    const parsed = parseStepLine(`${line('S3', { 8: 'S1' })} | AIDX | none`, 'P', 7);
    expect(parsed.issues).toEqual([]);
    expect(parsed.step).toMatchObject({
      command: 'bun test tests/a.test.ts',
      id: 'S3',
      kind: 'run',
      line: 7,
      mark: ' ',
      number: 3,
      phase: 'P',
    });
    expect(parsed.step?.fields.Resp).toBe('AIDX');
    expect(parsed.step?.skipped).toBeUndefined();
  });

  test('keeps the pipe grammar free of label prefixes in field values', () => {
    const parsed = parseStepLine(
      '- [ ] S1 | a.ts | edit | need | none | run git status | exit 0 | red | none | none',
    );
    expect(parsed.step?.fields.Target).toBe('a.ts');
    expect(parsed.step?.fields.Dep).toBe('none');
  });

  test('accepts a skipped step with a reason', () => {
    const parsed = parseStepLine(`${line('S2', {}, '-')} | Skipped: not needed`);
    expect(parsed.step?.skipped).toBe('not needed');
    expect(parsed.step?.mark).toBe('-');
  });

  test('accepts a done step', () => {
    expect(parseStepLine(line('S2', {}, 'x')).step?.mark).toBe('x');
  });

  test.each([
    ['not a task', 'column 0'],
    ['  - [ ] S1 | x', 'column 0'],
    [line('S1', {}, '~'), 'unknown checkbox mark'],
    [line('X1'), 'must be an id'],
    [line('S0'), 'must be an id'],
    ['- [ ] S1 | a | b', 'expected 9 to 11 fields'],
    [`${line('S1')} | a | b | extra`, 'expected 9 to 11 fields'],
    [line('S1', {}, '-'), 'must end with'],
    [`${line('S1', {}, '-')} | Skipped:`, 'must end with'],
    [`${line('S1')} | Skipped: why`, 'only a [-] step'],
    [line('S1', { 1: '' }), 'field Do is empty'],
    [line('S1', { 4: 'deploy x' }), 'Cmd must start with'],
    [line('S1', { 4: 'run ' }), 'names no command'],
    [line('S1', { 4: 'manual look' }), 'Expect of a non-run step'],
    [line('S1', { 5: 'fine' }), 'Expect of a run step'],
  ])('rejects %p', (text, reason) => {
    const parsed = parseStepLine(text, 'P', 4);
    expect(parsed.step).toBeUndefined();
    expect(parsed.issues.join(' ')).toContain(reason);
  });
});

describe('parseWorkflowSteps', () => {
  const body = (...lines: readonly string[]): string =>
    [
      '### Phase 1',
      '',
      'prose line',
      ...lines,
      '### Phase 2',
      '- [ ] S9 | x | y | z | k | run git status | exit 0 | s | R-1 | none',
    ].join('\n');
  const plain = (id: string, deps = 'none', maps = 'R-1', cmd = 'run git status'): string =>
    `- [ ] ${id} | a.ts | edit | need | none | ${cmd} | exit 0 | red | ${maps} | ${deps}`;

  test('collects steps with their phase and reports no issue for a clean plan', () => {
    const parsed = parseWorkflowSteps(body(plain('S1'), plain('S2', 'S1', 'R-1, R-2')));
    expect(parsed.issues).toEqual([]);
    expect(parsed.steps.map((step) => [step.id, step.phase])).toEqual([
      ['S1', 'Phase 1'],
      ['S2', 'Phase 1'],
      ['S9', 'Phase 2'],
    ]);
  });

  test('reports duplicate and descending ids', () => {
    const parsed = parseWorkflowSteps(body(plain('S3'), plain('S3'), plain('S2')));
    expect(parsed.issues.filter((issue) => issue.includes('does not ascend'))).toHaveLength(2);
  });

  test('reports an unresolved or forward Dep', () => {
    const parsed = parseWorkflowSteps(body(plain('S1', 'S5'), plain('S2', 'S1, S7')));
    expect(parsed.issues).toEqual([
      'S1: Dep S5 does not name an earlier step.',
      'S2: Dep S7 does not name an earlier step.',
    ]);
  });

  test('reports a bad Maps entry', () => {
    expect(parseWorkflowSteps(body(plain('S1', 'none', 'X-1'))).issues).toEqual([
      'S1: Maps entry X-1 is not an R-n id or none.',
    ]);
    expect(parseWorkflowSteps(body(plain('S1', 'none', 'none'))).issues).toEqual([]);
  });

  test('applies the allowlist to run steps only', () => {
    const parsed = parseWorkflowSteps(
      body(
        plain('S1', 'none', 'R-1', 'run rm x'),
        plain('S2', 'none', 'R-1', 'manual rm x'),
      ).replace(
        /\| exit 0 \| red \| R-1 \| none\n- \[ \] S2 \|(.*)\| exit 0/u,
        '| exit 0 | red | R-1 | none\n- [ ] S2 |$1| observed: ok',
      ),
    );
    expect(parsed.issues.join('\n')).toContain('S1: command executable "rm"');
    expect(parsed.issues.join('\n')).not.toContain('S2: command');
  });

  test('passes the agents root to the allowlist', () => {
    const text = body(plain('S1', 'none', 'R-1', 'run bun /agents/scripts/x.ts'));
    expect(parseWorkflowSteps(text, '/agents').issues).toEqual([]);
    expect(parseWorkflowSteps(text).issues).not.toEqual([]);
  });

  test('reports a malformed task item and keeps parsing', () => {
    const parsed = parseWorkflowSteps(body('- [ ] broken', plain('S1')));
    expect(parsed.issues.length).toBeGreaterThan(0);
    expect(parsed.steps.map((step) => step.id)).toContain('S1');
  });
});

describe('normalizedBodyHash', () => {
  const plan = [
    '---',
    'status: "pending"',
    '---',
    '# Title',
    '- [ ] S1 | a | b | c | d | run git status | exit 0 | e | R-1 | none',
    '- [ ] S2 | a | b | c | d | run git status | exit 0 | e | R-1 | S1',
  ].join('\n');

  test('is a sha256 hex string', () => {
    expect(normalizedBodyHash(plan)).toMatch(/^[0-9a-f]{64}$/u);
  });

  test('ignores checkbox marks, skipped suffixes, and the frontmatter', () => {
    const flipped = plan
      .replace('status: "pending"', 'status: "completed"')
      .replace('- [ ] S1', '- [x] S1')
      .replace('- [ ] S2', '- [-] S2')
      .replace(/(S2 .*)$/u, '$1 | Skipped: no longer needed');
    expect(normalizedBodyHash(flipped)).toBe(normalizedBodyHash(plan));
  });

  test('detects any other edit', () => {
    expect(normalizedBodyHash(plan.replace('# Title', '# Other'))).not.toBe(
      normalizedBodyHash(plan),
    );
    expect(normalizedBodyHash(plan.replace('| e |', '| f |'))).not.toBe(normalizedBodyHash(plan));
  });
});

describe('flipCheckbox', () => {
  const plan = [
    '# T',
    '- [ ] S1 | a | b | c | d | run git status | exit 0 | e | R-1 | none',
    '- [ ] S2 | a | b | c | d | run git status | exit 0 | e | R-1 | S1',
    '',
  ].join('\n');

  test('marks one step done and changes nothing else', () => {
    const next = flipCheckbox(plan, 'S2', 'x');
    expect(next).toBe(plan.replace('- [ ] S2', '- [x] S2'));
  });

  test('marks a step skipped with a trimmed reason and replaces an old suffix', () => {
    const skipped = flipCheckbox(plan, 'S1', '-', ' obsolete ');
    expect(skipped).toContain('- [-] S1 | a');
    expect(skipped).toContain('| R-1 | none | Skipped: obsolete');
    const redone = flipCheckbox(skipped, 'S1', '-', 'other');
    expect(redone).toContain('| none | Skipped: other');
    expect(redone).not.toContain('obsolete');
    expect(flipCheckbox(skipped, 'S1', 'x')).toBe(plan.replace('- [ ] S1', '- [x] S1'));
  });

  test('keeps the hash invariant across flips', () => {
    expect(normalizedBodyHash(flipCheckbox(flipCheckbox(plan, 'S1', 'x'), 'S2', '-', 'why'))).toBe(
      normalizedBodyHash(plan),
    );
  });

  test('rejects a skip without a reason and an unknown step', () => {
    expect(() => flipCheckbox(plan, 'S1', '-', '  ')).toThrow('needs a reason');
    expect(() => flipCheckbox(plan, 'S9', 'x')).toThrow('Step S9 was not found');
  });
});

describe('agentsRootOf', () => {
  test('returns the .agents directory above the plans folder', () => {
    expect(agentsRootOf('/Users/me/.agents/plans/idx/demo.md')).toBe('/Users/me/.agents');
  });

  test('returns an empty string for a path outside a plans folder', () => {
    expect(agentsRootOf('/work/notes/demo.md')).toBe('');
    expect(agentsRootOf('')).toBe('');
  });
});
