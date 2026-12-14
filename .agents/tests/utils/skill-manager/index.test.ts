import { expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import * as path from 'node:path';
import realMatter from 'gray-matter';

interface AllSkillsFixtureOptions {
  readonly agentsFiles?: readonly (readonly [string, string])[];
  readonly agentsNames?: readonly string[];
  readonly comprehension?: readonly (readonly [string, string])[];
  readonly evalFiles?: readonly string[];
  readonly matrix?: string;
  readonly projectNames?: readonly string[];
  readonly rubric?: string | null;
  readonly skills?: readonly string[];
  readonly source?: string;
  readonly triggerQueries?: string | null;
}

mock.module('node:path', () => path);
mock.module('node:os', () => ({ ...realOs, homedir: mock(() => '/test-home') }));
mock.module('gray-matter', () => ({ default: realMatter }));

const {
  createSkillManagerPacket,
  evaluateSkillManagerBatch,
  evaluateSkillMatrix,
  ignoredByAgentsGitignore,
  initializeSkill,
  linkedEvidencePaths,
  localMarkdownLinkTargets,
  parseMatrixJsonl,
  parseSkillRubric,
  reviewSkillProse,
  validateAllSkills,
  validateInstructionSets,
  validateSkill,
} = await import('../../../utils/skill-manager/index.js');

const validRubric = [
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

test('creates a matrix-definition packet from the draft state', () => {
  const packet = createSkillManagerPacket({
    failedAssertionIds: [],
    reviewId: 'improve-skill',
    state: 'draft',
    targetSkillPath: '/skills/example',
  });
  expect(packet.nextPhase).toBe('baseline');
  expect(packet.requiredActionGroups[0]?.requiredAssertionIds).toEqual(['matrix-definition']);
});

test('requires failed assertions and rejects a state without an action', () => {
  expect(() =>
    createSkillManagerPacket({
      failedAssertionIds: [],
      reviewId: 'improve-skill',
      state: 'candidate_requested',
      targetSkillPath: '/skills/example',
    }),
  ).toThrow('At least one failed assertion');
  expect(() =>
    createSkillManagerPacket({
      failedAssertionIds: ['case-a'],
      reviewId: 'improve-skill',
      state: 'accepted',
      targetSkillPath: '/skills/example',
    }),
  ).toThrow('No Skill Manager action packet');
});

test.each(['candidate_requested', 'candidate_checked'] as const)(
  'creates an evaluation packet for %s',
  (state) => {
    const packet = createSkillManagerPacket({
      failedAssertionIds: ['scope'],
      reviewId: 'improve-skill',
      state,
      targetSkillPath: '/skills/example',
    });
    expect(packet.nextPhase).toBe('evaluate');
    expect(packet.requiredActionGroups[0]?.title).toContain('Repair');
  },
);

test('parses and evaluates a frozen candidate and challenge matrix', () => {
  const matrix = parseMatrixJsonl(
    [
      JSON.stringify({
        assertions: [{ expected: 'required', kind: 'required-text' }],
        failureMode: 'missing',
        id: 'candidate',
        independentVerifier: 'source-structure',
        repairBoundary: '/skill',
        scenario: 'content',
        visibility: 'candidate',
      }),
      JSON.stringify({
        assertions: [{ expected: 'secret', kind: 'forbidden-text' }],
        failureMode: 'leak',
        id: 'challenge',
        independentVerifier: 'source-structure',
        repairBoundary: '/skill',
        scenario: 'safety',
        visibility: 'challenge',
      }),
    ].join('\n'),
  );
  expect(
    evaluateSkillMatrix(
      matrix,
      { delegatedChecks: {}, ownedFiles: new Set(), text: 'required' },
      'f',
      'candidate_checked',
    ).checks[0]?.status,
  ).toBe('passed');
  expect(
    evaluateSkillMatrix(
      matrix,
      { delegatedChecks: {}, ownedFiles: new Set(), text: 'safe' },
      'f',
      'challenge_checked',
    ).checks[0]?.status,
  ).toBe('passed');
  expect(() => parseMatrixJsonl('{')).toThrow('line 1');
});

test('batches independent candidates and challenges only after every candidate passes', () => {
  const matrix = parseMatrixJsonl(
    [
      JSON.stringify({
        assertions: [{ expected: 'required', kind: 'required-text' }],
        failureMode: 'missing',
        id: 'candidate',
        independentVerifier: 'source-structure',
        repairBoundary: '/skill',
        scenario: 'content',
        visibility: 'candidate',
      }),
      JSON.stringify({
        assertions: [{ expected: 'forbidden', kind: 'forbidden-text' }],
        failureMode: 'leak',
        id: 'challenge',
        independentVerifier: 'source-structure',
        repairBoundary: '/skill',
        scenario: 'safety',
        visibility: 'challenge',
      }),
    ].join('\n'),
  );
  const results = evaluateSkillManagerBatch('intent', 'candidate', [
    {
      matrix,
      matrixPath: '/matrix-a.jsonl',
      sourceText: 'required',
      targetSkillPath: '/skills/a/SKILL.md',
    },
    {
      matrix,
      matrixPath: '/matrix-b.jsonl',
      sourceText: 'required',
      targetSkillPath: '/skills/b/SKILL.md',
    },
  ]);
  expect(results.results).toHaveLength(2);
  expect(results.results.every((result) => result.challenge)).toBe(true);
  expect(results.results.every((result) => !result.repair)).toBe(true);
});

test('returns one targeted repair packet and suppresses challenges when a candidate fails', () => {
  const matrix = parseMatrixJsonl(
    JSON.stringify({
      assertions: [{ expected: 'required', kind: 'required-text' }],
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
      sourceText: 'missing',
      targetSkillPath: '/skills/a/SKILL.md',
    },
  ]);
  expect(results.results[0]?.challenge).toBeUndefined();
  expect(results.results[0]?.repair?.requiredActionGroups[0]?.requiredAssertionIds).toEqual([
    'candidate',
  ]);
});

test('records baseline receipts without issuing a challenge or repair packet', () => {
  const matrix = parseMatrixJsonl(
    JSON.stringify({
      assertions: [{ expected: 'required', kind: 'required-text' }],
      failureMode: 'missing',
      id: 'candidate',
      independentVerifier: 'source-structure',
      repairBoundary: '/skill',
      scenario: 'content',
      visibility: 'candidate',
    }),
  );
  const results = evaluateSkillManagerBatch('intent', 'baseline', [
    {
      matrix,
      matrixPath: '/matrix.jsonl',
      sourceText: 'required',
      targetSkillPath: '/skills/a/SKILL.md',
    },
  ]);
  expect(results.results[0]).toEqual(
    expect.objectContaining({
      candidate: expect.objectContaining({ state: 'baseline_recorded' }),
    }),
  );
  expect(results.results[0]?.challenge).toBeUndefined();
  expect(results.results[0]?.repair).toBeUndefined();
});

test('requires at least one batch target', () => {
  expect(() => evaluateSkillManagerBatch('intent', 'baseline', [])).toThrow(
    'At least one skill matrix and target pair',
  );
});

test('scaffolds a new skill without overwriting an existing skill', async () => {
  const files = new Map<string, string>();
  const fileSystem = {
    mkdir: mock(async () => undefined),
    readFile: mock(async (path: string) => {
      const content = files.get(path);
      if (content === undefined) {
        throw new Error('missing');
      }
      return content;
    }),
    writeFile: mock(async (path: string, content: string) => {
      files.set(path, content);
    }),
  };
  const receipt = await initializeSkill(
    fileSystem,
    '/tmp/skills/example-skill',
    'Handle example work.',
  );
  expect(receipt).toEqual({
    description: 'Handle example work.',
    name: 'example-skill',
    path: '/tmp/skills/example-skill',
    status: 'created',
  });
  expect(files.get('/tmp/skills/example-skill/SKILL.md')).toContain(
    'description: "Handle example work."',
  );
  expect(files.get('/tmp/skills/example-skill/SKILL.md')).toContain('## 1. Role & Scope');
  const scaffoldHeadings = (files.get('/tmp/skills/example-skill/SKILL.md') ?? '')
    .split('\n')
    .filter((line) => line.startsWith('## '));
  expect(scaffoldHeadings).toEqual([
    '## 1. Role & Scope',
    '## 2. Usage',
    '## 3. Immutable Operational Rules',
    '## 4. Input & Context Schema',
    '## 5. Ordered Execution Chain',
    '## 6. Output & Completion Contract',
    '## 7. Evaluation Anchors',
  ]);
  const scaffold = files.get('/tmp/skills/example-skill/SKILL.md') ?? '';
  const usageHeading = scaffold.indexOf('## 2. Usage');
  const chainHeading = scaffold.indexOf('## 5. Ordered Execution Chain');
  const chainDiagram = scaffold.indexOf('request -> artifact and active owner');
  const firstChainStep = scaffold.indexOf('1. **Intake:**');
  expect(usageHeading).toBeLessThan(chainHeading);
  expect(chainDiagram).toBeGreaterThan(chainHeading);
  expect(chainDiagram).toBeLessThan(firstChainStep);
  expect(scaffold).toContain('/example-skill <required-input>');
  expect(initializeSkill(fileSystem, 'relative-skill', 'A description.')).rejects.toThrow(
    'must be absolute',
  );
  expect(initializeSkill(fileSystem, '/tmp/skills/empty-description', '  ')).rejects.toThrow(
    'must be absolute',
  );
  expect(
    initializeSkill(fileSystem, '/tmp/skills/example-skill', 'A replacement description.'),
  ).rejects.toThrow('Skill already exists');
});

test('validates skill frontmatter, name, description, and instructions', async () => {
  const fileSystem = {
    readFile: mock(async () =>
      [
        '---',
        'name: example-skill',
        'description: Handle example work.',
        '---',
        '',
        '# Example Skill',
        '',
        'Follow the contract.',
      ].join('\n'),
    ),
  };
  expect(validateSkill(fileSystem, '/tmp/skills/example-skill')).resolves.toEqual({
    description: 'Handle example work.',
    name: 'example-skill',
    path: '/tmp/skills/example-skill',
    status: 'valid',
  });
  expect(validateSkill(fileSystem, '/tmp/skills/ExampleSkill')).rejects.toThrow(
    'lowercase letters',
  );
  expect(validateSkill(fileSystem, 'relative-skill')).rejects.toThrow('must be absolute');
  expect(
    validateSkill(
      { readFile: mock(async () => '# Missing frontmatter') },
      '/tmp/skills/example-skill',
    ),
  ).rejects.toThrow('must contain valid name');
  expect(
    validateSkill(
      {
        readFile: mock(async () => {
          throw new Error('read failed');
        }),
      },
      '/tmp/skills/example-skill',
    ),
  ).rejects.toThrow('frontmatter is invalid');
  expect(
    validateSkill(
      {
        readFile: mock(async () =>
          [
            '---',
            'name: example-skill',
            `description: ${'x'.repeat(1025)}`,
            '---',
            '',
            '# Example Skill',
          ].join('\n'),
        ),
      },
      '/tmp/skills/example-skill',
    ),
  ).rejects.toThrow('at most 1024 characters');
});

test('rejects malformed rubric contracts and unauthorized matrix verifiers', async () => {
  expect(() =>
    parseSkillRubric(validRubric.replace('schemaVersion: 1', 'schemaVersion: 2')),
  ).toThrow('schemaVersion 1');
  expect(() =>
    parseSkillRubric(
      validRubric.replace(
        'requiredCaseFields: [id, visibility, scenario, assertions, failureMode, repairBoundary, independentVerifier]',
        'requiredCaseFields: [id]',
      ),
    ),
  ).toThrow('every matrix field');
  const unauthorizedMatrix = [
    matrixRowFor('candidate').replace(
      '"independentVerifier":"source-structure"',
      '"independentVerifier":"matrix-shape"',
    ),
    matrixRowFor('challenge').replace(
      '"independentVerifier":"source-structure"',
      '"independentVerifier":"matrix-shape"',
    ),
  ].join('\n');
  expect(
    validateAllSkills(
      allSkillsFileSystemFor({ matrix: unauthorizedMatrix }),
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('does not authorize every matrix verifier');
});

const comprehensionSetFor = (subject: string, target: string, kind = 'comprehension'): string =>
  JSON.stringify({
    kind,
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

const demoComprehensionFiles = (): readonly (readonly [string, string])[] => [
  [
    '/tmp/.agents/skills/demo/evals/comprehension/SKILL.json',
    comprehensionSetFor('demo--SKILL', '../../SKILL.md'),
  ],
  [
    '/tmp/.agents/skills/demo/evals/comprehension/evals-rubric.json',
    comprehensionSetFor('demo--evals-rubric', '../../evals/rubric.md'),
  ],
];

const triggerQueriesFor = (skillName = 'demo', negatives = 2): string =>
  JSON.stringify({
    pass_threshold: 0.5,
    queries: ['train', 'validation'].flatMap((split) => [
      { id: `${split}-p1`, query: `${split} positive one`, should_trigger: true, split },
      { id: `${split}-p2`, query: `${split} positive two`, should_trigger: true, split },
      ...Array.from({ length: negatives }, (_, index) => ({
        id: `${split}-n${index}`,
        query: `${split} negative ${index}`,
        should_trigger: false,
        split,
      })),
    ]),
    runs_per_query: 3,
    skill_name: skillName,
  });

test('validates every skill matrix, rubric, and prose link under one skills root', async () => {
  const matrix = [
    JSON.stringify({
      assertions: [{ expected: 'contract', kind: 'required-text' }],
      failureMode: 'missing contract',
      id: 'candidate',
      independentVerifier: 'source-structure',
      repairBoundary: 'SKILL.md',
      scenario: 'contract',
      visibility: 'candidate',
    }),
    JSON.stringify({
      assertions: [{ expected: 'secret', kind: 'forbidden-text' }],
      failureMode: 'secret leak',
      id: 'challenge',
      independentVerifier: 'source-structure',
      repairBoundary: 'SKILL.md',
      scenario: 'safety',
      visibility: 'challenge',
    }),
  ].join('\n');
  const files = new Map<string, string>([
    [
      '/tmp/.agents/skills/demo/SKILL.md',
      ['---', 'name: demo', 'description: Demo skill.', '---', '', '# Demo', '', 'contract'].join(
        '\n',
      ),
    ],
    ['/tmp/.agents/skills/demo/evals/cases.jsonl', matrix],
    ['/tmp/.agents/skills/demo/evals/rubric.md', validRubric],
    ['/tmp/.agents/skills/demo/evals/trigger-queries.json', triggerQueriesFor()],
    ...demoComprehensionFiles(),
  ]);
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents/skills': ['demo'],
    '/tmp/.agents/skills/demo': ['SKILL.md', 'evals'],
    '/tmp/.agents/skills/demo/evals': ['cases.jsonl', 'rubric.md', 'comprehension'],
    '/tmp/.agents/skills/demo/evals/comprehension': ['SKILL.json', 'evals-rubric.json'],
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
  expect(validateAllSkills(fileSystem, '/tmp/.agents/skills')).resolves.toEqual(
    expect.objectContaining({
      matrixCount: 1,
      skillCount: 1,
      status: 'valid',
    }),
  );
});

const demoSkillSource = [
  '---',
  'name: demo',
  'description: Demo skill.',
  '---',
  '',
  '# Demo',
  '',
  'contract',
].join('\n');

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

const fullSkillMatrix = [matrixRowFor('candidate'), matrixRowFor('challenge')].join('\n');

const optionalSkillFilesFor = (
  options: AllSkillsFixtureOptions,
): readonly (readonly [string, string])[] => [
  ...(options.triggerQueries === null
    ? []
    : ([
        [
          '/tmp/.agents/skills/demo/evals/trigger-queries.json',
          options.triggerQueries ?? triggerQueriesFor(),
        ],
      ] as const)),
  ...(options.rubric === null
    ? []
    : ([['/tmp/.agents/skills/demo/evals/rubric.md', options.rubric ?? validRubric]] as const)),
];

const allSkillsFileSystemFor = (options: AllSkillsFixtureOptions = {}) => {
  const evalFiles = options.evalFiles ?? ['cases.jsonl', 'rubric.md'];
  const skills = options.skills ?? ['demo'];
  const files = new Map<string, string>([
    ['/tmp/.agents/skills/demo/SKILL.md', options.source ?? demoSkillSource],
    ['/tmp/.agents/skills/demo/evals/cases.jsonl', options.matrix ?? fullSkillMatrix],
    ['/tmp/.agents/skills/demo/evals/other.jsonl', options.matrix ?? fullSkillMatrix],
    ...(options.comprehension ?? demoComprehensionFiles()),
    ...(options.agentsFiles ?? []),
    ...optionalSkillFilesFor(options),
  ]);
  const directories: Record<string, readonly string[]> = {
    '/tmp': ['.agents', ...(options.projectNames ?? [])],
    '/tmp/.agents': ['skills', ...(options.agentsNames ?? [])],
    '/tmp/.agents/skills': skills,
    '/tmp/.agents/skills/demo': ['SKILL.md', 'evals'],
    '/tmp/.agents/skills/demo/evals': [...evalFiles, 'comprehension'],
    '/tmp/.agents/skills/demo/evals/comprehension': ['SKILL.json', 'evals-rubric.json'],
  };
  return {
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
};

test('reports every deterministic all-skill validation boundary', async () => {
  expect(
    validateAllSkills(allSkillsFileSystemFor({ evalFiles: [] }), '/tmp/.agents/skills'),
  ).rejects.toThrow('no evaluation matrix');
  expect(
    validateAllSkills(
      allSkillsFileSystemFor({ evalFiles: ['other.jsonl', 'rubric.md'] }),
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('canonical evaluation matrix');
  expect(
    validateAllSkills(
      allSkillsFileSystemFor({ evalFiles: ['cases.jsonl'], rubric: null }),
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('nonblank evaluation rubric');
  expect(
    validateAllSkills(
      allSkillsFileSystemFor({
        source: demoSkillSource.replace('contract', 'missing'),
      }),
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('candidate evaluation failed');
  expect(
    validateAllSkills(
      allSkillsFileSystemFor({ source: `${demoSkillSource}\nsecret` }),
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('challenge evaluation failed');
  expect(
    validateAllSkills(
      allSkillsFileSystemFor({ matrix: matrixRowFor('candidate') }),
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('at least one candidate and one challenge');
  expect(
    validateAllSkills(
      allSkillsFileSystemFor({
        source: `${demoSkillSource}\n[Missing](./missing.md)`,
      }),
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('Skill prose review failed');
  expect(
    validateAllSkills(allSkillsFileSystemFor({ skills: [] }), '/tmp/.agents/skills'),
  ).rejects.toThrow('No skills found');
  expect(validateAllSkills(allSkillsFileSystemFor(), 'relative-skills')).rejects.toThrow(
    'absolute skills root',
  );
  expect(
    validateAllSkills({ readFile: async () => demoSkillSource }, '/tmp/.agents/skills'),
  ).rejects.toThrow('absolute skills root and directory listing');
  let directoryReads = 0;
  expect(
    validateAllSkills(
      {
        readdir: async (_path: string) => {
          directoryReads += 1;
          if (directoryReads === 1) {
            return [{ isDirectory: () => true, name: 'demo' }];
          }
          return undefined as never;
        },
        readFile: async (path: string): Promise<string> =>
          path.endsWith('/SKILL.md') ? demoSkillSource : '# Rubric',
      },
      '/tmp/.agents/skills',
    ),
  ).rejects.toThrow('directory listing support');
});

test('requires a valid, balanced trigger query set named for the skill', async () => {
  const validate = (triggerQueries: string | null) =>
    validateAllSkills(allSkillsFileSystemFor({ triggerQueries }), '/tmp/.agents/skills');
  expect(validate(null)).rejects.toThrow('trigger query set is missing');
  expect(validate(triggerQueriesFor('other'))).rejects.toThrow(
    'skill_name other does not match the skill directory',
  );
  expect(validate(triggerQueriesFor('demo', 1))).rejects.toThrow(
    'Trigger query set is invalid: Split train needs at least two',
  );
});

test('requires a matching comprehension set for every markdown file in a skill', async () => {
  const validate = (comprehension: readonly (readonly [string, string])[]) =>
    validateAllSkills(allSkillsFileSystemFor({ comprehension }), '/tmp/.agents/skills');
  const [skillSet, rubricSet] = demoComprehensionFiles() as [
    readonly [string, string],
    readonly [string, string],
  ];
  const rubricPath = rubricSet[0];
  expect(validate([skillSet])).rejects.toThrow('evals-rubric.json');
  expect(
    validate([skillSet, [rubricPath, comprehensionSetFor('demo--wrong', '../../evals/rubric.md')]]),
  ).rejects.toThrow('skill_name must be demo--evals-rubric');
  expect(
    validate([skillSet, [rubricPath, comprehensionSetFor('demo--evals-rubric', '../../other.md')]]),
  ).rejects.toThrow('target must be ../../evals/rubric.md');
  expect(
    validate([skillSet, [rubricPath, triggerQueriesFor('demo--evals-rubric')]]),
  ).rejects.toThrow('kind must be comprehension');
});

test('requires a comprehension set for AGENTS and CLAUDE instruction documents', async () => {
  const instruction = (name: string, set?: string): readonly (readonly [string, string])[] => [
    [`/tmp/.agents/${name}`, '# Policy'],
    ...(set === undefined
      ? []
      : ([[`/tmp/.agents/corpus/comprehension/${name.replace(/\.md$/u, '')}.json`, set]] as const)),
  ];
  const run = (names: readonly string[], files: readonly (readonly [string, string])[]) =>
    validateAllSkills(
      allSkillsFileSystemFor({ agentsFiles: files, agentsNames: names }),
      '/tmp/.agents/skills',
    );
  expect(run(['AGENTS.md'], instruction('AGENTS.md'))).rejects.toThrow(
    'AGENTS.json: the trigger query set is missing',
  );
  expect(
    run(
      ['AGENTS.md', 'notes.md'],
      instruction('AGENTS.md', comprehensionSetFor('instructions--agents', '../../AGENTS.md')),
    ),
  ).resolves.toMatchObject({ status: 'valid' });
  expect(
    run(
      ['CLAUDE.local.md'],
      instruction(
        'CLAUDE.local.md',
        comprehensionSetFor('instructions--claude.local', '../../CLAUDE.local.md'),
      ),
    ),
  ).resolves.toMatchObject({ status: 'valid' });
  const direct = await validateInstructionSets(allSkillsFileSystemFor(), '/tmp/.agents');
  expect(direct).toBe(0);
});

test('requires a comprehension set for project-root instruction documents', async () => {
  const set = (name: string, target: string, subject = `instructions--${name.toLowerCase()}`) =>
    [
      [`/tmp/.agents/corpus/comprehension/${name}.json`, comprehensionSetFor(subject, target)],
    ] as const;
  const run = (
    projectNames: readonly string[],
    agentsFiles: readonly (readonly [string, string])[] = [],
    agentsNames: readonly string[] = [],
  ) =>
    validateAllSkills(
      allSkillsFileSystemFor({ agentsFiles, agentsNames, projectNames }),
      '/tmp/.agents/skills',
    );
  expect(run(['AGENTS.override.md'])).rejects.toThrow('AGENTS.override.json');
  expect(
    run(['AGENTS.override.md', 'README.md'], set('AGENTS.override', '../../../AGENTS.override.md')),
  ).resolves.toMatchObject({ status: 'valid' });
  expect(
    run(['AGENTS.override.md'], set('AGENTS.override', '../../AGENTS.override.md')),
  ).rejects.toThrow('target must be ../../../AGENTS.override.md');
  expect(
    run(['AGENTS.override.md'], set('AGENTS.override', '../../../AGENTS.override.md', 'other')),
  ).rejects.toThrow('skill_name must be instructions--agents.override');
  // An agents-root document of the same name owns the set; the project-root copy is skipped.
  expect(
    run(
      ['AGENTS.md'],
      [['/tmp/.agents/AGENTS.md', '# Policy'], ...set('AGENTS', '../../AGENTS.md')],
      ['AGENTS.md'],
    ),
  ).resolves.toMatchObject({ status: 'valid' });
  const fileSystem = allSkillsFileSystemFor({ projectNames: ['notes.md'] });
  expect(await validateInstructionSets(fileSystem, '/tmp/.agents')).toBe(0);
});

test('validates a project-root instruction document the agents root does not own', async () => {
  const fileSystem = allSkillsFileSystemFor({
    agentsFiles: [
      ['/tmp/.agents/AGENTS.md', '# Policy'],
      [
        '/tmp/.agents/corpus/comprehension/AGENTS.json',
        comprehensionSetFor('instructions--agents', '../../AGENTS.md'),
      ],
    ],
    agentsNames: ['AGENTS.md'],
    projectNames: ['AGENTS.override.md'],
  });

  expect(validateInstructionSets(fileSystem, '/tmp/.agents')).rejects.toThrow(
    'AGENTS.override.json',
  );
});

test('does not treat the home directory or a non-dot runtime as a project root', async () => {
  const home = (await import('node:os')).homedir();
  const listing = (names: readonly string[]) =>
    names.map((name) => ({ isDirectory: () => false, name }));
  const fileSystem = {
    readdir: async (directory: string) =>
      directory === home || directory === '/tmp' ? listing(['CLAUDE.md']) : [],
    readFile: async (file: string): Promise<string> => {
      throw new Error(`Missing ${file}`);
    },
  };
  expect(await validateInstructionSets(fileSystem, `${home}/.agents`)).toBe(0);
  expect(await validateInstructionSets(fileSystem, '/tmp/other-runtime')).toBe(0);
});

test('parses prose-only local links and honors the runtime ignore boundary', async () => {
  const files: Record<string, string> = {
    '/tmp/.agents/.gitignore': '/skills/aidx/sessions',
    '/tmp/.agents/skills/aidx/sessions/goal.md': '# Goal',
    '/tmp/.agents/skills/demo/agents/openai.yaml': 'display_name: Demo',
    '/tmp/.agents/skills/demo/guide.md': '# Guide',
    '/tmp/.agents/skills/demo/SKILL.md': [
      '[Guide](./guide.md)',
      '[Out of scope](../../outside.md)',
      // biome-ignore lint/security/noSecrets: deterministic test or regex fixture content, not a credential
      '```md\n[Example](./missing.md)\n```',
    ].join('\n'),
  };
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents/skills/aidx': ['sessions'],
    '/tmp/.agents/skills/aidx/sessions': ['goal.md'],
    '/tmp/.agents/skills/demo': ['SKILL.md', 'agents', 'guide.md'],
    '/tmp/.agents/skills/demo/agents': ['openai.yaml'],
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
  const receipt = await reviewSkillProse(fileSystem, [
    '/tmp/.agents/skills/demo',
    '/tmp/.agents/skills/aidx/sessions',
  ]);
  const skillSource = files['/tmp/.agents/skills/demo/SKILL.md'] ?? '';
  const gitignore = files['/tmp/.agents/.gitignore'] ?? '';
  expect(localMarkdownLinkTargets(skillSource)).toEqual(['./guide.md', '../../outside.md']);
  expect(
    ignoredByAgentsGitignore('/tmp/.agents', '/tmp/.agents/skills/aidx/sessions', gitignore),
  ).toBe(true);
  expect(receipt.prosePaths).not.toContain('/tmp/.agents/skills/aidx/sessions/goal.md');
  expect(receipt.checkedLocalLinkTargets).toBe(2);
  expect(receipt.findings).toEqual([
    {
      kind: 'out-of-scope-local-link',
      sourcePath: '/tmp/.agents/skills/demo/SKILL.md',
      targetPath: '/tmp/.agents/outside.md',
    },
  ]);
});

test('reports missing reference links and rejects invalid prose-review roots', async () => {
  const files: Record<string, string> = {
    '/tmp/.agents/.gitignore': '',
    '/tmp/.agents/skills/demo/SKILL.md': [
      '[Missing](./missing.md)',
      // biome-ignore lint/security/noSecrets: deterministic test or regex fixture content, not a credential
      '[External](https://example.com)',
      '[Reference][missing-reference]',
      '[missing-reference]: ./missing-reference.md',
    ].join('\n'),
    '/tmp/project/README.md': '# Project',
  };
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents/skills/demo': ['SKILL.md'],
    '/tmp/project': ['README.md'],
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
  const receipt = await reviewSkillProse(fileSystem, ['/tmp/.agents/skills/demo', '/tmp/project']);
  expect(receipt.checkedLocalLinkTargets).toBe(2);
  expect(receipt.findings).toEqual([
    {
      kind: 'missing-local-link',
      sourcePath: '/tmp/.agents/skills/demo/SKILL.md',
      targetPath: '/tmp/.agents/skills/demo/missing-reference.md',
    },
    {
      kind: 'missing-local-link',
      sourcePath: '/tmp/.agents/skills/demo/SKILL.md',
      targetPath: '/tmp/.agents/skills/demo/missing.md',
    },
  ]);
  expect(reviewSkillProse(fileSystem, [])).rejects.toThrow('at least one absolute root');
  expect(
    reviewSkillProse({ readFile: fileSystem.readFile }, ['/tmp/.agents/skills/demo']),
  ).rejects.toThrow('directory listing support');
});

test('skips directory entries whose names have non-prose extensions', async () => {
  const fileSystem = {
    readdir: async (path: string) => {
      if (path === '/tmp/.agents/skills/demo') {
        return [{ isDirectory: () => true, name: 'generated.js' }];
      }
      return [];
    },
    readFile: async () => '# ignored',
  };
  expect(reviewSkillProse(fileSystem, ['/tmp/.agents/skills/demo'])).resolves.toMatchObject({
    prosePaths: [],
  });
});

test('excludes the loom template namespace from prose review', async () => {
  const files: Record<string, string> = {
    '/tmp/.agents/skills/demo/SKILL.md': '# Demo skill',
    '/tmp/.agents/templates/loom/compress.md': '# Compress channel',
  };
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents': ['skills', 'templates'],
    '/tmp/.agents/skills': ['demo'],
    '/tmp/.agents/skills/demo': ['SKILL.md'],
    '/tmp/.agents/templates': ['loom'],
    '/tmp/.agents/templates/loom': ['compress.md'],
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
  const receipt = await reviewSkillProse(fileSystem, ['/tmp/.agents']);
  expect(receipt.prosePaths).toEqual(['/tmp/.agents/skills/demo/SKILL.md']);
  expect(receipt.ignoredPaths).toContain('/tmp/.agents/templates/loom');
});

test('reviewSkillProse reports every missing local link in sorted order', async () => {
  const files: Record<string, string> = {
    '/tmp/.agents/skills/demo/SKILL.md': [
      'See [zeta](references/zeta.md) and [alpha](references/alpha.md).',
      // biome-ignore lint/security/noSecrets: -
      'Remote [site](https://example.com/page.md) and [anchor](#usage).',
    ].join('\n'),
  };
  const directories: Record<string, readonly string[]> = {
    '/tmp/.agents': ['skills'],
    '/tmp/.agents/skills': ['demo'],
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

  const receipt = await reviewSkillProse(fileSystem, ['/tmp/.agents']);

  expect(receipt.checkedLocalLinkTargets).toBe(2);
  expect(receipt.findings).toEqual([
    {
      kind: 'missing-local-link',
      sourcePath: '/tmp/.agents/skills/demo/SKILL.md',
      targetPath: '/tmp/.agents/skills/demo/references/alpha.md',
    },
    {
      kind: 'missing-local-link',
      sourcePath: '/tmp/.agents/skills/demo/SKILL.md',
      targetPath: '/tmp/.agents/skills/demo/references/zeta.md',
    },
  ]);
});

test('linkedEvidencePaths resolves existing local Markdown links once each, in order', async () => {
  const files: Record<string, string> = {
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
      'See [one](references/one.md), [one again](references/one.md) and [two](references/two.md).',
      'Missing [gone](references/gone.md), remote [site](https://example.com/x.md),',
      'fragment [section](#intro) and binary [asset](references/logo.png).',
    ].join('\n'),
  );

  expect(paths).toEqual(['/skills/demo/references/one.md', '/skills/demo/references/two.md']);
});

test('linkedEvidencePaths reads nothing when the source links no local Markdown', async () => {
  const readFile = mock(async (): Promise<string> => {
    throw new Error('unexpected read');
  });

  const paths = await linkedEvidencePaths({ readFile }, '/skills/demo', 'No links here.');

  expect(paths).toEqual([]);
  expect(readFile).not.toHaveBeenCalled();
});
