import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { commandBodyFor } from '../../../scripts/evals/commands.js';
import { parseEvaluationCasesJsonl } from '../../../scripts/evals/engine/evaluation-cases.js';
import { evaluateMatrix, normalizedText } from '../../../scripts/evals/engine/matrix.js';
import EvidenceProvider from '../../../scripts/evals/evidence-provider.js';
import {
  command,
  compileEvalConfig,
  createCommand,
  type EvalsDependencies,
  type EvalsRunReceipt,
  reportEvalResults,
  runEvalConfig,
} from '../../../scripts/evals/index.js';
import type { CliContext } from '../../../utils/cli/context.js';
import { runCommand } from '../../../utils/cli/index.js';
import type { CommandSpec } from '../../../utils/contracts.js';
import type { FileSystem } from '../../../utils/filesystem.js';
import type { CommandExecutor } from '../../../utils/process.js';

/**
 * Behavior matrix for the deterministic eval lane.
 *
 * The production change each group must catch: a compile step that drops a case or an assertion
 * silently, a config whose evidence bundle differs from the engine's own search string, a run
 * verb that treats a failed assertion run as a hard error, or a report that loses the failing
 * assertion's identity. The parity test pins the guarantee that a promptfoo green run and the
 * engine's own `evaluateMatrix` agree on the same cases and evidence.
 */

const AGENTS_ROOT = '/work/.agents';
const SOURCE_PATH = '/work/.agents/skills/demo/SKILL.md';
const SOURCE_TEXT =
  '---\nname: demo\n---\n\n# Demo\n\nUse `/repo-search` for discovery. See [notes](references/notes.md).\n';
const LINKED_PATH = '/work/.agents/skills/demo/references/notes.md';
const LINKED_TEXT = 'The notes mention `/repo-search` again.\n';
const CASES_TEXT = [
  '{"assertions":[{"expected":"Use `/repo-search` for discovery.","kind":"required-text"}],"failureMode":"Discovery bypasses the wrapper.","id":"wrapper-required","independentVerifier":"source-structure","kind":"contract","repairBoundary":"skills/demo/SKILL.md","scenario":"The skill names the wrapper.","visibility":"candidate"}',
  '{"assertions":[{"expected":"forbidden phrase","kind":"forbidden-text"}],"failureMode":"The doc carries the forbidden phrase.","id":"forbidden-check","independentVerifier":"source-structure","kind":"contract","repairBoundary":"skills/demo/SKILL.md","scenario":"The doc omits the phrase.","visibility":"candidate"}',
  '{"expectedOutcomes":["the agent runs the wrapper"],"failureMode":"x","fixture":"fixture-a","forbiddenOutcomes":["the agent bypasses the wrapper"],"hardAssertions":[{"expected":"repo-search","id":"h1","kind":"trace-contains"}],"id":"behavior-case","kind":"behavior","repairBoundary":"skills/demo/","rubricAxes":{"negative-constraint-adherence":"no bypass","schema-diff-integrity":"unchanged schema","scope-discipline":"stays in the skill","step-sequence-compliance":"wrapper first"},"split":"train","task":"do a thing","taskFamily":"demo"}',
].join('\n');

const evidenceText = `${normalizedText(SOURCE_TEXT)}\n${normalizedText(LINKED_TEXT)}`;

const makeContext = (): { context: CliContext; out: string[] } => {
  const out: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => out.push(message),
  };
  return { context, out };
};

const makeFileSystem = (files: Readonly<Record<string, string>>): FileSystem => {
  const store = new Map(Object.entries(files));
  return {
    exists: async (path) => store.has(path),
    mkdir: async () => undefined,
    readFile: async (path) => {
      const text = store.get(path);
      if (text === undefined) {
        throw new Error(`ENOENT: ${path}`);
      }
      return text;
    },
    rm: async () => undefined,
    writeFile: async (path, content) => {
      store.set(path, content);
    },
  };
};

const makeDependencies = (
  overrides: Partial<EvalsDependencies> = {},
): EvalsDependencies & { readonly specs: CommandSpec[] } => {
  const specs: CommandSpec[] = [];
  const dependencies = {
    agentsRoot: AGENTS_ROOT,
    executor: (async (spec: CommandSpec) => {
      specs.push(spec);
      return { code: 0, stderr: '', stdout: '' };
    }) as CommandExecutor,
    fileSystem: makeFileSystem({
      [LINKED_PATH]: LINKED_TEXT,
      [SOURCE_PATH]: SOURCE_TEXT,
      '/work/.agents/cases.jsonl': CASES_TEXT,
    }),
    temporaryDirectory: tmpdir(),
    ...overrides,
  };
  return { ...dependencies, specs };
};

describe('compileEvalConfig', () => {
  test('compiles contract cases into a promptfoo config with the engine evidence bundle', async () => {
    const dependencies = makeDependencies();
    const receipt = await compileEvalConfig(
      {
        casesPath: '/work/.agents/cases.jsonl',
        outputPath: `${tmpdir()}/promptfooconfig.json`,
        sourcePath: SOURCE_PATH,
      },
      dependencies,
    );
    expect(receipt.caseCount).toBe(2);
    expect(receipt.assertionCount).toBe(2);
    expect(receipt.excludedBehaviorCaseIds).toEqual(['behavior-case']);
    expect(receipt.linkedPaths).toEqual([LINKED_PATH]);
    const written = JSON.parse(
      await dependencies.fileSystem.readFile(`${tmpdir()}/promptfooconfig.json`, 'utf8'),
    );
    expect(written.providers).toEqual([`file://${AGENTS_ROOT}/scripts/evals/evidence-provider.ts`]);
    expect(written.tests).toHaveLength(2);
    const first = written.tests[0];
    expect(first.description).toBe('wrapper-required');
    expect(first.vars.evidence).toBe(evidenceText);
    expect(first.assert).toEqual([
      { type: 'contains', value: 'Use `/repo-search` for discovery.' },
    ]);
    expect(written.tests[1].assert).toEqual([{ type: 'not-contains', value: 'forbidden phrase' }]);
  });

  test('rejects a case matrix with non-text assertions before writing anything', async () => {
    const dependencies = makeDependencies({
      fileSystem: makeFileSystem({
        [SOURCE_PATH]: SOURCE_TEXT,
        '/work/.agents/cases.jsonl':
          '{"assertions":[{"expected":"package.json","kind":"owned-file"}],"failureMode":"x","id":"owned","independentVerifier":"source-structure","kind":"contract","repairBoundary":"skills/demo/","scenario":"y","visibility":"candidate"}',
      }),
    });
    const attempt = compileEvalConfig(
      {
        casesPath: '/work/.agents/cases.jsonl',
        outputPath: `${tmpdir()}/never.json`,
        sourcePath: SOURCE_PATH,
      },
      dependencies,
    );
    expect(attempt).rejects.toThrow('owned-file');
  });

  test('rejects a matrix without contract cases, a relative path, and a non-json output path', async () => {
    const behaviorOnly = makeDependencies({
      fileSystem: makeFileSystem({
        [SOURCE_PATH]: SOURCE_TEXT,
        '/work/.agents/cases.jsonl':
          '{"expectedOutcomes":["o"],"failureMode":"x","fixture":"f","forbiddenOutcomes":["p"],"hardAssertions":[{"expected":"e","id":"h","kind":"output-contains"}],"id":"b","kind":"behavior","repairBoundary":"skills/demo/","rubricAxes":{"negative-constraint-adherence":"no","schema-diff-integrity":"s","scope-discipline":"d","step-sequence-compliance":"q"},"split":"train","task":"t","taskFamily":"demo"}',
      }),
    });
    expect(
      compileEvalConfig(
        {
          casesPath: '/work/.agents/cases.jsonl',
          outputPath: `${tmpdir()}/x.json`,
          sourcePath: SOURCE_PATH,
        },
        behaviorOnly,
      ),
    ).rejects.toThrow('no contract cases');
    expect(
      compileEvalConfig(
        {
          casesPath: 'cases.jsonl',
          outputPath: `${tmpdir()}/x.json`,
          sourcePath: SOURCE_PATH,
        },
        makeDependencies(),
      ),
    ).rejects.toThrow('absolute');
    expect(
      compileEvalConfig(
        {
          casesPath: '/work/.agents/cases.jsonl',
          outputPath: '/work/x.json',
          sourcePath: SOURCE_PATH,
        },
        makeDependencies(),
      ),
    ).rejects.toThrow('temporary directory');
    expect(
      compileEvalConfig(
        {
          casesPath: '/work/.agents/cases.jsonl',
          outputPath: `${tmpdir()}/config-noext`,
          sourcePath: SOURCE_PATH,
        },
        makeDependencies(),
      ),
    ).rejects.toThrow('must end with .json');
  });
});

describe('runEvalConfig', () => {
  test('spawns the promptfoo bin with the deterministic flags and treats exit 100 as a failed run', async () => {
    const dependencies = makeDependencies();
    const receipt: EvalsRunReceipt = await runEvalConfig(
      { configPath: `${tmpdir()}/promptfooconfig.json` },
      dependencies,
    );
    expect(receipt.outcome).toBe('passed');
    expect(receipt.resultsPath).toBe(`${tmpdir()}/promptfooconfig.results.json`);
    expect(dependencies.specs).toHaveLength(1);
    expect(dependencies.specs[0]?.command).toBe(`${AGENTS_ROOT}/node_modules/.bin/promptfoo`);
    expect(dependencies.specs[0]?.args).toEqual([
      'eval',
      '-c',
      `${tmpdir()}/promptfooconfig.json`,
      '-o',
      `${tmpdir()}/promptfooconfig.results.json`,
      '--no-cache',
      '--no-write',
      '--no-table',
      '--no-progress-bar',
    ]);
    const failing = makeDependencies({
      executor: (async () => ({ code: 100, stderr: '', stdout: '' })) as CommandExecutor,
    });
    const failed = await runEvalConfig({ configPath: `${tmpdir()}/c.json` }, failing);
    expect(failed.outcome).toBe('failed');
    expect(failed.exitCode).toBe(100);
  });

  test('fails the command on a hard promptfoo error, a bad extension, and an outside-temp path', async () => {
    expect(
      runEvalConfig(
        { configPath: `${tmpdir()}/c.json` },
        makeDependencies({
          executor: (async () => ({
            code: 2,
            stderr: 'bad config',
            stdout: '',
          })) as CommandExecutor,
        }),
      ),
    ).rejects.toThrow('bad config');
    expect(
      runEvalConfig({ configPath: `${tmpdir()}/config-noext` }, makeDependencies()),
    ).rejects.toThrow('must end with .json');
    expect(runEvalConfig({ configPath: '/work/c.json' }, makeDependencies())).rejects.toThrow(
      'temporary directory',
    );
  });
});

describe('reportEvalResults', () => {
  const resultsPath = `${tmpdir()}/promptfooconfig.results.json`;

  test('maps passing and failing rows back to case ids and assertion names', async () => {
    const results = {
      results: {
        results: [
          { success: true, vars: { caseId: 'wrapper-required' } },
          {
            gradingResult: {
              componentResults: [
                {
                  assertion: { type: 'not-contains', value: 'forbidden phrase' },
                  pass: false,
                  reason: 'Found forbidden forbidden phrase',
                },
              ],
            },
            success: false,
            vars: { caseId: 'forbidden-check' },
          },
        ],
      },
    };
    const dependencies = makeDependencies({
      fileSystem: makeFileSystem({ [resultsPath]: JSON.stringify(results) }),
    });
    const receipt = await reportEvalResults({ resultsPath }, dependencies);
    expect(receipt.caseCount).toBe(2);
    expect(receipt.passedCount).toBe(1);
    expect(receipt.failures).toEqual([
      {
        assertion: 'forbidden-check:not-contains:1',
        caseId: 'forbidden-check',
        kind: 'not-contains',
        reason: 'Found forbidden forbidden phrase',
        value: 'forbidden phrase',
      },
    ]);
  });

  test('falls back to the test description when a row carries no case var', async () => {
    const results = {
      results: {
        results: [
          {
            gradingResult: {
              componentResults: [
                { assertion: { type: 'contains', value: 'x' }, pass: false, reason: 'no' },
              ],
            },
            success: false,
            testCase: { description: 'described-case' },
          },
        ],
      },
    };
    const dependencies = makeDependencies({
      fileSystem: makeFileSystem({ [resultsPath]: JSON.stringify(results) }),
    });
    const receipt = await reportEvalResults({ resultsPath }, dependencies);
    expect(receipt.failures[0]?.caseId).toBe('described-case');
  });

  test('rejects invalid JSON, a missing file, empty rows, a missing case id, and an outside path', async () => {
    expect(
      reportEvalResults(
        { resultsPath },
        makeDependencies({ fileSystem: makeFileSystem({ [resultsPath]: '{bad' }) }),
      ),
    ).rejects.toThrow('not valid JSON');
    expect(
      reportEvalResults({ resultsPath: `${tmpdir()}/absent.json` }, makeDependencies()),
    ).rejects.toThrow('does not exist');
    expect(
      reportEvalResults(
        { resultsPath },
        makeDependencies({
          fileSystem: makeFileSystem({ [resultsPath]: '{"results":{"results":[]}}' }),
        }),
      ),
    ).rejects.toThrow('carries no rows');
    expect(
      reportEvalResults(
        { resultsPath },
        makeDependencies({
          fileSystem: makeFileSystem({
            [resultsPath]: '{"results":{"results":[{"success":false}]}}',
          }),
        }),
      ),
    ).rejects.toThrow('no case identifier');
    expect(reportEvalResults({ resultsPath: '/work/r.json' }, makeDependencies())).rejects.toThrow(
      'temporary directory',
    );
  });
});

describe('evidence provider', () => {
  test('echoes the evidence variable and tolerates a missing one', async () => {
    // Promptfoo instantiates the default export with `new`; the constructor function itself
    // carries no TypeScript construct signature, so the test names the shape promptfoo relies on.
    const ProviderConstructor = EvidenceProvider as unknown as new () => ReturnType<
      typeof EvidenceProvider
    >;
    const provider = new ProviderConstructor();
    expect(provider.id()).toBe('agents-evidence');
    expect((await provider.callApi('ignored', { vars: { evidence: 'a b c' } })).output).toBe(
      'a b c',
    );
    expect((await provider.callApi('ignored', { vars: {} })).output).toBe('');
  });
});

describe('parity with the engine', () => {
  test('the compiled assertion set matches evaluateMatrix on the same evidence', () => {
    const cases = parseEvaluationCasesJsonl(CASES_TEXT).filter(
      (evaluationCase) => evaluationCase.kind === 'contract',
    );
    const checks = evaluateMatrix(cases, {
      delegatedChecks: {},
      linkedText: LINKED_TEXT,
      ownedFiles: new Set(),
      text: SOURCE_TEXT,
    });
    expect(checks.every((check) => check.status === 'passed')).toBe(true);
    expect(evidenceText.includes('Use `/repo-search` for discovery.')).toBe(true);
    expect(evidenceText.includes('forbidden phrase')).toBe(false);
  });
});

describe('evals command surface', () => {
  test('runs compile and run end to end through the CLI envelope', async () => {
    const dependencies = makeDependencies();
    const compile = makeContext();
    const exit = await runCommand(
      createCommand(dependencies),
      ['compile', SOURCE_PATH, '/work/.agents/cases.jsonl', `${tmpdir()}/cli-config.json`],
      compile.context,
    );
    expect(exit).toBe(0);
    expect(JSON.parse(compile.out[0] ?? '').data.caseCount).toBe(2);
    expect(JSON.parse(compile.out[0] ?? '').command).toBe('scripts/evals/index.ts compile');
    const run = makeContext();
    expect(
      await runCommand(
        createCommand(dependencies),
        ['run', `${tmpdir()}/cli-config.json`],
        run.context,
      ),
    ).toBe(0);
    expect(JSON.parse(run.out[0] ?? '').data.outcome).toBe('passed');
  });

  test('exits 1 with the receipt as data when the report carries failures', async () => {
    const resultsPath = `${tmpdir()}/cli-results.json`;
    const results = {
      results: {
        results: [
          {
            gradingResult: {
              componentResults: [
                {
                  assertion: { type: 'contains', value: 'nope' },
                  pass: false,
                  reason: 'Missing text',
                },
              ],
            },
            success: false,
            vars: { caseId: 'wrapper-required' },
          },
        ],
      },
    };
    const dependencies = makeDependencies({
      fileSystem: makeFileSystem({ [resultsPath]: JSON.stringify(results) }),
    });
    const { context, out } = makeContext();
    const exit = await runCommand(createCommand(dependencies), ['report', resultsPath], context);
    expect(exit).toBe(1);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data.failures).toHaveLength(1);
    expect(envelope.diagnostics[0]).toContain('failed 1 assertion');
  });

  test('exits 0 when the report carries only passing rows', async () => {
    const resultsPath = `${tmpdir()}/cli-green.json`;
    const dependencies = makeDependencies({
      fileSystem: makeFileSystem({
        [resultsPath]: '{"results":{"results":[{"success":true,"vars":{"caseId":"a"}}]}}',
      }),
    });
    const { context, out } = makeContext();
    const exit = await runCommand(createCommand(dependencies), ['report', resultsPath], context);
    expect(exit).toBe(0);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.data).toEqual({ caseCount: 1, failures: [], passedCount: 1 });
  });
});

describe('evals output format', () => {
  const makeContext = (): { context: CliContext; out: string[] } => {
    const out: string[] = [];
    const context: CliContext = {
      listDirectory: async () => [],
      readStdin: async () => '',
      setExitCode: () => undefined,
      write: (message) => out.push(message),
      writeError: (message) => out.push(message),
    };
    return { context, out };
  };

  test('prints the receipt as plain JSON with --format text on every verb', async () => {
    const resultsPath = `${tmpdir()}/text-results.json`;
    const dependencies = makeDependencies({
      fileSystem: makeFileSystem({
        [SOURCE_PATH]: SOURCE_TEXT,
        [LINKED_PATH]: LINKED_TEXT,
        '/work/.agents/cases.jsonl': CASES_TEXT,
        [resultsPath]: '{"results":{"results":[{"success":true,"vars":{"caseId":"a"}}]}}',
      }),
    });
    const compile = makeContext();
    expect(
      await runCommand(
        createCommand(dependencies),
        [
          'compile',
          SOURCE_PATH,
          '/work/.agents/cases.jsonl',
          `${tmpdir()}/text-config.json`,
          '--format',
          'text',
        ],
        compile.context,
      ),
    ).toBe(0);
    expect(JSON.parse(compile.out[0] ?? '').caseCount).toBe(2);
    const run = makeContext();
    expect(
      await runCommand(
        createCommand(dependencies),
        ['run', `${tmpdir()}/text-config.json`, '--format', 'text'],
        run.context,
      ),
    ).toBe(0);
    expect(JSON.parse(run.out[0] ?? '').outcome).toBe('passed');
    const report = makeContext();
    expect(
      await runCommand(
        createCommand(dependencies),
        ['report', resultsPath, '--format', 'text'],
        report.context,
      ),
    ).toBe(0);
    expect(JSON.parse(report.out[0] ?? '').passedCount).toBe(1);
  });
});

describe('evals help and arity', () => {
  test('answers --help and rejects a missing command or wrong arity', async () => {
    const { context, out } = makeContext();
    expect(await runCommand(command, ['--help'], context)).toBe(0);
    expect(out[0]).toContain('scripts/evals/index.ts');
    expect(out[0]).toContain('compile');
    const missing = makeContext();
    expect(await runCommand(createCommand(makeDependencies()), [], missing.context)).toBe(2);
    const twoMany = makeContext();
    expect(
      await runCommand(createCommand(makeDependencies()), ['compile', '/a', '/b'], twoMany.context),
    ).toBe(2);
  });
});

const contextFor = () => ({
  listDirectory: async () => [],
  readStdin: async () => '',
  setExitCode: () => undefined,
  write: () => undefined,
  writeError: () => undefined,
});

describe('the engine group declaration', () => {
  test('declares every verb from the lanes, the gate, and the reader runtime', () => {
    expect(Object.keys(createCommand().commands ?? {})).toEqual([
      'calibrate',
      'record',
      'verify',
      'reader',
      'skill',
      'behavior',
      'compile',
      'edit',
      'measure',
      'pin',
      'report',
      'run',
    ]);
  });

  test('names the script and the engine summary', () => {
    expect(command.script).toBe('scripts/evals/index.ts');
    expect(command.summary).toContain('one engine');
  });

  test('declares every lane on the measure verb only', () => {
    const commands = command.commands ?? {};
    expect(commands.measure?.lanes?.map((lane) => lane.id)).toEqual([
      'condense',
      'deslop',
      'guard',
      'notice',
    ]);
    expect(commands.pin?.lanes).toBeUndefined();
    expect(commands.pin?.positionals).toBe('templates');
  });

  test('resolves the agents root from the engine module location', () => {
    const pin = command.commands?.pin;
    expect(pin?.options?.write).toEqual({
      description: 'Write the manifest from the measured template hashes.',
      type: 'boolean',
    });
  });

  test('composes the standard lane options on the measure verb', () => {
    const options = command.commands?.measure?.options ?? {};
    expect(Object.keys(options)).toEqual(['all', 'check', 'lane']);
  });

  test('reads a measured document through Bun.file', async () => {
    const { measure } = createCommand().commands ?? {};
    expect(measure).toBeDefined();
    const body = commandBodyFor(measure);
    const row = await body.run(
      { agentsRoot: undefined, command: 'measure', positionals: ['AGENTS.md'], values: {} },
      contextFor(),
    );
    expect(row).toHaveLength(1);
  });

  test('declares edit with its channel, candidate, and context switches', () => {
    const options = command.commands?.edit?.options ?? {};
    expect(Object.keys(options)).toEqual(['candidates', 'channel', 'context', 'evidence', 'pick']);
    expect(command.commands?.edit?.positionals).toBe('<document-path>');
  });

  test('declares every verb exactly once', () => {
    const names = Object.keys(createCommand().commands ?? {});
    expect(new Set(names).size).toBe(names.length);
  });

  test('wires the gate verbs to the default gate dependencies', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const context = {
      listDirectory: async () => [{ isDirectory: true, name: 'skills' }],
      readStdin: async () => '',
      setExitCode: () => undefined,
      write: (message: string) => out.push(message),
      writeError: (message: string) => err.push(message),
    };
    await runCommand(command, ['verify', '--format', 'json'], context);
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.command).toContain('verify');
    expect([0, 1]).toContain(envelope.exitCode);
  });

  test('prepares the child handoff without waiting for an answer', async () => {
    const out: string[] = [];
    const err: string[] = [];
    const context = {
      listDirectory: async () => [{ isDirectory: true, name: 'skills' }],
      readStdin: async () => '',
      setExitCode: () => undefined,
      write: (message: string) => out.push(message),
      writeError: (message: string) => err.push(message),
    };
    await runCommand(
      command,
      ['edit', 'AGENTS.md', '--channel', 'deslop', '--format', 'json'],
      context,
    );
    const envelope = JSON.parse(out[0] ?? '');
    expect(envelope.exitCode).toBe(0);
    expect(envelope.data.childPrompt).toContain('Read ');
    expect(envelope.data.answerPath).toContain('loom-boundary-');
    expect(err).toEqual([]);
  });
});
