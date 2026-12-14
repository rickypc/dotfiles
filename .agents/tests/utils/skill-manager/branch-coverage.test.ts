import { expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import * as path from 'node:path';
import realMatter from 'gray-matter';

mock.module('node:path', () => path);
mock.module('node:os', () => ({ ...realOs, homedir: mock(() => '/test-home') }));
mock.module('gray-matter', () => ({ default: realMatter }));

const {
  evaluateSkillManagerBatch,
  linkedEvidencePaths,
  parseMatrixJsonl,
  parseSkillRubric,
  reviewSkillProse,
  validateAllSkills,
  validateSkillEvaluations,
} = await import('../../../utils/skill-manager/index.js');

/**
 * Branch-coverage matrix for the skill-manager utility.
 *
 * The production change each group must catch: a guard that short-circuits before its predicate
 * runs, a collection that is empty in every earlier test, or a shared receipt whose counts come
 * from a shape no earlier test builds. Each case forces one guarded branch with real inputs and
 * asserts the observable result, never the branch itself.
 */

const rubricWithFields = (fields: readonly string[]): string =>
  [
    '---',
    'schemaVersion: 1',
    `requiredCaseFields: [${fields.join(', ')}]`,
    'requiredVisibility: [candidate, challenge]',
    'minimumPassRate: 1',
    'verifierIds: [source-structure]',
    '---',
    '',
    '# Rubric',
  ].join('\n');

const allFields = [
  'id',
  'visibility',
  'scenario',
  'assertions',
  'failureMode',
  'repairBoundary',
  'independentVerifier',
];

test('rejects a seven-field rubric whose set carries an unknown field', () => {
  expect(() => parseSkillRubric(rubricWithFields(['id', 'other', ...allFields.slice(1)]))).toThrow(
    'every matrix field',
  );
  expect(parseSkillRubric(rubricWithFields(allFields)).requiredCaseFields).toEqual(allFields);
});

test('parses every local Markdown link shape once, in first-seen order', async () => {
  const files: Record<string, string> = {
    '/skills/demo/references/atoms/three.md': 'three',
    '/skills/demo/references/one.md': 'one',
    '/skills/demo/references/two.md': 'two',
  };
  const fileSystem = {
    readFile: async (path: string): Promise<string> => {
      const content = files[path];
      if (content === undefined) {
        throw new Error(`Missing ${path}`);
      }
      return content;
    },
  };

  const paths = await linkedEvidencePaths(
    fileSystem,
    '/skills/demo',
    [
      'Angle [one](<references/one.md>) and inline [two](references/two.md "Title").',
      'Reference [three][ref] and remote [site](https://example.com/x.md).',
      // biome-ignore lint/security/noSecrets: deterministic test fixture content, not a credential
      'Anchor [cut](references/one.md#section?query) and image ![asset](references/logo.png).',
      '',
      '[ref]: references/atoms/three.md',
      '[gone]: references/missing.md',
    ].join('\n'),
  );

  expect(paths).toEqual([
    '/skills/demo/references/one.md',
    '/skills/demo/references/two.md',
    '/skills/demo/references/atoms/three.md',
  ]);
});

test('reports three unsorted findings in the deterministic receipt order', async () => {
  const files: Record<string, string> = {
    '/tmp/.agents/skills/demo/SKILL.md': [
      'See [zeta](references/zeta.md), [alpha](references/alpha.md) and [mid](references/mid.md).',
    ].join('\n'),
  };
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents/skills/demo': ['SKILL.md'],
  };
  const fileSystem = {
    readdir: async (path: string) =>
      (directories[path] ?? []).map((name) => ({
        isDirectory: () => directories[`${path}/${name}`] !== undefined,
        name,
      })),
    readFile: async (path: string): Promise<string> => {
      const content = files[path];
      if (content === undefined) {
        throw new Error(`Missing ${path}`);
      }
      return content;
    },
  };

  const receipt = await reviewSkillProse(fileSystem, ['/tmp/.agents/skills/demo']);

  expect(receipt.checkedLocalLinkTargets).toBe(3);
  expect(receipt.findings.map(({ targetPath }) => targetPath)).toEqual([
    '/tmp/.agents/skills/demo/references/alpha.md',
    '/tmp/.agents/skills/demo/references/mid.md',
    '/tmp/.agents/skills/demo/references/zeta.md',
  ]);
});

test('suppresses the challenge when every candidate passes and no challenge case exists', () => {
  const matrix = parseMatrixJsonl(
    JSON.stringify({
      assertions: [{ expected: 'contract', kind: 'required-text' }],
      failureMode: 'missing',
      id: 'candidate',
      independentVerifier: 'source-structure',
      repairBoundary: '/skill',
      scenario: 'content',
      visibility: 'candidate',
    }),
  );
  const results = evaluateSkillManagerBatch('intent', 'candidate', [
    {
      matrix,
      matrixPath: '/matrix.jsonl',
      sourceText: 'contract',
      targetSkillPath: '/skills/a/SKILL.md',
    },
  ]);
  expect(results.results[0]?.candidate.state).toBe('candidate_checked');
  expect(results.results[0]?.challenge).toBeUndefined();
  expect(results.results[0]?.repair).toBeUndefined();
});

const comprehensionSetFor = (subject: string, target: string): string =>
  JSON.stringify({
    kind: 'comprehension',
    queries: [
      ['t1', 'train', 'A'],
      ['t2', 'train', 'B'],
      ['v1', 'validation', 'C'],
      ['v2', 'validation', 'A'],
    ].map(([id, split, expected]) => ({
      expected,
      id,
      query: `Question ${id}?\nA) one\nB) two\nC) three`,
      split,
    })),
    runs_per_query: 3,
    skill_name: subject,
    target,
  });

const matrixRowFor = (visibility: 'candidate' | 'challenge'): string =>
  JSON.stringify({
    assertions: [
      {
        expected: visibility === 'candidate' ? 'contract' : 'secret',
        kind: visibility === 'candidate' ? 'required-text' : 'forbidden-text',
      },
    ],
    failureMode: 'invalid',
    id: visibility,
    independentVerifier: 'source-structure',
    repairBoundary: 'SKILL.md',
    scenario: visibility,
    visibility,
  });

const rubricFor = (): string =>
  [
    '---',
    'schemaVersion: 1',
    'requiredCaseFields: [id, visibility, scenario, assertions, failureMode, repairBoundary, independentVerifier]',
    'requiredVisibility: [candidate, challenge]',
    'minimumPassRate: 1',
    'verifierIds: [source-structure]',
    '---',
    '',
    '# Rubric',
  ].join('\n');

const skillSourceFor = (name: string): string =>
  ['---', `name: ${name}`, 'description: Demo skill.', '---', '', `# ${name}`, '', 'contract'].join(
    '\n',
  );

const triggerQueriesFor = (skillName: string): string =>
  JSON.stringify({
    pass_threshold: 0.5,
    queries: ['train', 'validation'].flatMap((split) => [
      { id: `${split}-p1`, query: `${split} positive one`, should_trigger: true, split },
      { id: `${split}-p2`, query: `${split} positive two`, should_trigger: true, split },
      { id: `${split}-n1`, query: `${split} negative one`, should_trigger: false, split },
      { id: `${split}-n2`, query: `${split} negative two`, should_trigger: false, split },
    ]),
    runs_per_query: 3,
    skill_name: skillName,
  });

const legacySkillFilesFor = (
  names: readonly string[],
): {
  readonly directories: Record<string, readonly string[]>;
  readonly files: Map<string, string>;
} => {
  const files = new Map<string, string>();
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents/skills': names,
  };
  for (const name of names) {
    files.set(`/tmp/.agents/skills/${name}/SKILL.md`, skillSourceFor(name));
    files.set(
      `/tmp/.agents/skills/${name}/evals/cases.jsonl`,
      [matrixRowFor('candidate'), matrixRowFor('challenge')].join('\n'),
    );
    files.set(
      `/tmp/.agents/skills/${name}/evals/other.jsonl`,
      [matrixRowFor('candidate'), matrixRowFor('challenge')].join('\n'),
    );
    files.set(`/tmp/.agents/skills/${name}/evals/rubric.md`, rubricFor());
    files.set(`/tmp/.agents/skills/${name}/evals/trigger-queries.json`, triggerQueriesFor(name));
    files.set(
      `/tmp/.agents/skills/${name}/evals/comprehension/SKILL.json`,
      comprehensionSetFor(`${name}--SKILL`, '../../SKILL.md'),
    );
    files.set(
      `/tmp/.agents/skills/${name}/evals/comprehension/evals-rubric.json`,
      comprehensionSetFor(`${name}--evals-rubric`, '../../evals/rubric.md'),
    );
    directories[`/tmp/.agents/skills/${name}`] = ['SKILL.md', 'evals'];
    directories[`/tmp/.agents/skills/${name}/evals`] = [
      'cases.jsonl',
      'other.jsonl',
      'rubric.md',
      'trigger-queries.json',
      'comprehension',
    ];
    directories[`/tmp/.agents/skills/${name}/evals/comprehension`] = [
      'SKILL.json',
      'evals-rubric.json',
    ];
  }
  return { directories, files };
};

test('validates a skill with two evaluation matrices and reports both', async () => {
  const { directories, files } = legacySkillFilesFor(['demo']);
  const fileSystem = {
    readdir: async (path: string) =>
      (directories[path] ?? []).map((name) => ({
        isDirectory: () => directories[`${path}/${name}`] !== undefined,
        name,
      })),
    readFile: async (path: string): Promise<string> => {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error(`Missing ${path}`);
      }
      return content;
    },
  };

  expect(await validateSkillEvaluations(fileSystem, '/tmp/.agents/skills/demo')).toBe(2);
});

test('reads linked evidence text when the skill source links a local guide', async () => {
  const files = new Map<string, string>([
    [
      '/tmp/.agents/skills/demo/SKILL.md',
      [
        '---',
        'name: demo',
        'description: Demo skill.',
        '---',
        '',
        '# Demo',
        '',
        'See [Guide](guide.md).',
      ].join('\n'),
    ],
    ['/tmp/.agents/skills/demo/guide.md', 'contract'],
    [
      '/tmp/.agents/skills/demo/evals/cases.jsonl',
      [matrixRowFor('candidate'), matrixRowFor('challenge')].join('\n'),
    ],
    ['/tmp/.agents/skills/demo/evals/rubric.md', rubricFor()],
    ['/tmp/.agents/skills/demo/evals/trigger-queries.json', triggerQueriesFor('demo')],
    [
      '/tmp/.agents/skills/demo/evals/comprehension/SKILL.json',
      comprehensionSetFor('demo--SKILL', '../../SKILL.md'),
    ],
    [
      '/tmp/.agents/skills/demo/evals/comprehension/guide.json',
      comprehensionSetFor('demo--guide', '../../guide.md'),
    ],
    [
      '/tmp/.agents/skills/demo/evals/comprehension/evals-rubric.json',
      comprehensionSetFor('demo--evals-rubric', '../../evals/rubric.md'),
    ],
  ]);
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents/skills': ['demo'],
    '/tmp/.agents/skills/demo': ['SKILL.md', 'guide.md', 'evals'],
    '/tmp/.agents/skills/demo/evals': [
      'cases.jsonl',
      'rubric.md',
      'trigger-queries.json',
      'comprehension',
    ],
    '/tmp/.agents/skills/demo/evals/comprehension': [
      'SKILL.json',
      'guide.json',
      'evals-rubric.json',
    ],
  };
  const fileSystem = {
    readdir: async (path: string) =>
      (directories[path] ?? []).map((name) => ({
        isDirectory: () => directories[`${path}/${name}`] !== undefined,
        name,
      })),
    readFile: async (path: string): Promise<string> => {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error(`Missing ${path}`);
      }
      return content;
    },
  };

  expect(await validateSkillEvaluations(fileSystem, '/tmp/.agents/skills/demo')).toBe(1);
});

test('validates two skills under one root and reports the suite count', async () => {
  const { directories, files } = legacySkillFilesFor(['demo', 'other']);
  const fileSystem = {
    readdir: async (path: string) =>
      (directories[path] ?? []).map((name) => ({
        isDirectory: () => directories[`${path}/${name}`] !== undefined,
        name,
      })),
    readFile: async (path: string): Promise<string> => {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error(`Missing ${path}`);
      }
      return content;
    },
  };

  const receipt = await validateAllSkills(fileSystem, '/tmp/.agents/skills');

  expect(receipt.skillCount).toBe(2);
  expect(receipt.matrixCount).toBe(4);
  expect(receipt.status).toBe('valid');
});

test('excludes an instruction-named directory from the root document list', async () => {
  const { directories, files } = legacySkillFilesFor(['demo']);
  directories['/tmp/.agents'] = ['AGENTS.md', 'CLAUDE.md'];
  directories['/tmp/.agents/CLAUDE.md'] = ['inner.md'];
  files.set('/tmp/.agents/AGENTS.md', '# Policy');
  files.set('/tmp/.agents/CLAUDE.md/inner.md', '# Inner');
  const fileSystem = {
    readdir: async (path: string) =>
      (directories[path] ?? []).map((name) => ({
        isDirectory: () => directories[`${path}/${name}`] !== undefined,
        name,
      })),
    readFile: async (path: string): Promise<string> => {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error(`Missing ${path}`);
      }
      return content;
    },
  };
  files.set(
    '/tmp/.agents/corpus/comprehension/AGENTS.json',
    comprehensionSetFor('instructions--agents', '../../AGENTS.md'),
  );
  directories['/tmp/.agents/evals'] = ['comprehension'];
  directories['/tmp/.agents/corpus/comprehension'] = ['AGENTS.json'];

  const receipt = await validateAllSkills(fileSystem, '/tmp/.agents/skills');

  expect(receipt.status).toBe('valid');
  expect(receipt.prose.prosePaths).toContain('/tmp/.agents/skills/demo/evals/rubric.md');
});
