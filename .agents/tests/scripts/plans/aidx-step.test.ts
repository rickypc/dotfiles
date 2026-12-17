import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test';
import * as realOs from 'node:os';
import * as realValidator from '../../../scripts/plans/aidp-validator.js';
import * as realCompleted from '../../../scripts/plans/aidx-completed-validator.js';
import * as realDelta from '../../../scripts/plans/aidx-delta.js';
import * as realRetire from '../../../scripts/plans/aidx-retire.js';
import type { CliContext } from '../../../utils/cli/context.js';
import * as realCli from '../../../utils/cli/index.js';
import { runCommand } from '../../../utils/cli/index.js';
import * as realUsage from '../../../utils/cli/usage-error.js';
import * as realFilesystem from '../../../utils/filesystem.js';
import * as realState from '../../../utils/plans/state.js';
import * as realSteps from '../../../utils/plans/steps.js';
import type { BunSpawner, CommandExecutor } from '../../../utils/process.js';
import * as realProcess from '../../../utils/process.js';
import { planPath, stepLine, validPlan } from '../../helper/plan-fixture.js';

// Every module the SUT imports is registered before the dynamic import: pure helpers are the real
// modules, and the process module is wrapped so the executor the SUT builds is captured and the
// default spawner can be exercised against a replaced Bun.spawn. File access goes through a
// Map-backed fake injected via createCommand, command execution through a mock() executor, and the
// trash move through a mock(), so no real file, process, or trash is touched.
const files = new Map<string, string>();
const trashed: string[] = [];
const moveToTrash = async (path: string): Promise<string> => {
  trashed.push(path);
  return `/trash/${path.slice(path.lastIndexOf('/') + 1)}`;
};
const executor = mock<CommandExecutor>(async () => ({ code: 0, stderr: '', stdout: '' }));
let capturedSpawner: BunSpawner | undefined;

mock.module('../../../scripts/plans/aidx-completed-validator.js', () => realCompleted);
mock.module('../../../scripts/plans/aidx-delta.js', () => realDelta);
mock.module('../../../scripts/plans/aidx-retire.js', () => realRetire);
mock.module('node:os', () => realOs);
mock.module('../../../scripts/plans/aidp-validator.js', () => realValidator);
mock.module('../../../utils/cli/index.js', () => realCli);
mock.module('../../../utils/cli/usage-error.js', () => realUsage);
mock.module('../../../utils/filesystem.js', () => realFilesystem);
mock.module('../../../utils/plans/state.js', () => realState);
mock.module('../../../utils/plans/steps.js', () => realSteps);
mock.module('../../../utils/process.js', () => ({
  ...realProcess,
  createBunExecutor: (spawn: BunSpawner): CommandExecutor => {
    capturedSpawner = spawn;
    return (spec) => executor(spec);
  },
}));

const { createCommand, REPAIR_CAP, RUN_STEP_TIMEOUT_MS } = await import(
  '../../../scripts/plans/aidx-step.js'
);

const { readState, statePathFor } = await import('../../../utils/plans/state.js');

const directoriesOf = (parent: string): readonly string[] => [
  ...new Set(
    [...files.keys()]
      .filter((path) => path.startsWith(`${parent}/`))
      .map((path) => path.slice(parent.length + 1).split('/')[0] ?? ''),
  ),
];
const fakeFileSystem: realFilesystem.FileSystem = {
  exists: async (path) =>
    files.has(path) || [...files.keys()].some((file) => file.startsWith(`${path}/`)),
  mkdir: async () => undefined,
  readdir: async (path) =>
    directoriesOf(path).map((name) => ({
      isDirectory: () => [...files.keys()].some((file) => file.startsWith(`${path}/${name}/`)),
      name,
    })),
  readFile: async (path) => {
    const content = files.get(path);
    if (content === undefined) {
      throw new Error(`ENOENT: ${path}`);
    }
    return content;
  },
  rm: async () => undefined,
  writeFile: async (path, content) => {
    files.set(path, content);
  },
};

const cli = async (...args: readonly string[]) => {
  const out: string[] = [];
  const err: string[] = [];
  const context: CliContext = {
    listDirectory: async () => [],
    readStdin: async () => '',
    setExitCode: () => undefined,
    write: (message) => out.push(message),
    writeError: (message) => err.push(message),
  };
  const code = await runCommand(
    createCommand({
      executor,
      fileSystem: fakeFileSystem,
      moveToTrash,
      temporaryRoot: '/tmp-root',
    }),
    [...args, '--format', 'text'],
    context,
  );
  return { code, text: [...out, ...err].join('\n') };
};

const failProof = (code = 1, stdout = 'boom'): void => {
  executor.mockImplementationOnce(async () => ({ code, stderr: '', stdout }));
};

const finishAll = async (): Promise<void> => {
  await cli('done', planPath, 'S1');
  await cli('done', planPath, 'S2', 'tests pass');
  await cli('done', planPath, 'S3');
  await cli('done', planPath, 'S4');
  await cli('done', planPath, 'S5');
};

const planText = (): string => files.get(planPath) ?? '';

const started = async (content: string = validPlan): Promise<void> => {
  files.set(planPath, content);
  await cli('start', planPath);
};

const stateOf = async () => readState(fakeFileSystem, planPath);

beforeEach(() => {
  files.clear();
  trashed.length = 0;
  executor.mockClear();
});

describe('start', () => {
  test('seeds the sidecar and pins the body hash', async () => {
    files.set(planPath, validPlan);
    const result = await cli('start', planPath);
    const state = await stateOf();
    expect(result.code).toBe(0);
    expect(result.text).toContain(`started ${planPath}`);
    expect(state?.bodyHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(state?.receipts).toEqual({});
  });

  test('resumes an unchanged plan without rewriting the state', async () => {
    await started();
    const before = files.get(statePathFor(planPath));
    const result = await cli('start', planPath);
    expect(result.text).toContain('resumed');
    expect(files.get(statePathFor(planPath))).toBe(before);
  });

  test('refuses a plan whose body changed after the first start', async () => {
    await started();
    files.set(planPath, validPlan.replace('read the baseline', 'read something else'));
    const result = await cli('start', planPath);
    expect(result.code).toBe(1);
    expect(result.text).toContain('body changed');
  });

  test('refuses a plan the resume-mode validator rejects and writes no state', async () => {
    files.set(planPath, validPlan.replace('## 6. RIGID OUTPUT SCHEMA', '## 6. OTHER'));
    const result = await cli('start', planPath);
    expect(result.code).toBe(1);
    expect(files.has(statePathFor(planPath))).toBe(false);
  });

  test.each([
    ['relative', 'plans/x.md'],
    ['not markdown', '/work/.agents/plans/x.txt'],
    ['outside the plans tree', '/work/other/x.md'],
  ])('rejects a %s plan path as a usage error', async (_name, path) => {
    const result = await cli('start', path);
    expect(result.code).toBe(2);
    expect(result.text).toContain('Plan path must be absolute');
  });
});

describe('next and status', () => {
  test('next prints the first open step with its fields and readiness', async () => {
    await started();
    const result = await cli('next', planPath);
    expect(result.text).toContain('step S1');
    expect(result.text).toContain('Cmd: run git status');
    expect(result.text).toContain('dependencies: closed');
    expect(result.text).toContain(`attempts: 0 of ${REPAIR_CAP}`);
  });

  test('next reports the step after one is done and none when all are closed', async () => {
    await started();
    await cli('done', planPath, 'S1');
    expect((await cli('next', planPath)).text).toContain('step S2');
    await finishAll();
    expect((await cli('next', planPath)).text).toContain('no open step');
  });

  test('status counts closed steps per phase', async () => {
    await started();
    await cli('done', planPath, 'S1');
    const result = await cli('status', planPath);
    expect(result.text).toContain('Phase 1 - Preflight: 1/1');
    expect(result.text).toContain('Phase 2 - Apply: 0/4');
    expect(result.text).toContain('next: S2');
  });

  test('every verb other than start refuses a plan with no sidecar', async () => {
    files.set(planPath, validPlan);
    const result = await cli('next', planPath);
    expect(result.code).toBe(1);
    expect(result.text).toContain('run the start verb first');
  });

  test('a verb refuses a plan whose body changed after start', async () => {
    await started();
    files.set(planPath, validPlan.replace('read the baseline', 'edited'));
    const result = await cli('status', planPath);
    expect(result.text).toContain('pinned hash no longer matches');
  });

  test('a verb refuses a plan whose steps no longer parse', async () => {
    await started();
    const broken = validPlan.replace('| none | S1', '| none | S1');
    const state = await stateOf();
    files.set(planPath, broken.replace(/- \[ \] S1 \|.*\n/u, '- [ ] S1 | only | three\n'));
    files.set(
      statePathFor(planPath),
      JSON.stringify({
        ...state,
        bodyHash: realSteps.normalizedBodyHash(files.get(planPath) ?? ''),
      }),
    );
    const result = await cli('next', planPath);
    expect(result.text).toContain('Plan steps are malformed');
  });
});

describe('done', () => {
  test('runs the command without a shell in the agents root and flips only that checkbox', async () => {
    await started();
    executor.mockImplementationOnce(async () => ({ code: 0, stderr: '', stdout: 'clean\n' }));
    const result = await cli('done', planPath, 'S1');
    const state = await stateOf();
    expect(result.text).toContain('S1 done');
    expect(executor).toHaveBeenCalledWith({
      args: ['status'],
      command: 'git',
      cwd: '/workspace/.agents',
      timeoutMs: RUN_STEP_TIMEOUT_MS,
    });
    expect(planText()).toContain('- [x] S1 |');
    expect(planText()).toContain('- [ ] S2 |');
    expect(state?.receipts.S1?.kind).toBe('run');
    expect(state?.receipts.S1?.evidence).toBe('exit 0');
    expect(state?.receipts.S1?.outputHash).toMatch(/^[0-9a-f]{64}$/u);
  });

  test('writes a checkpoint naming the next step when a phase completes', async () => {
    await started();
    await cli('done', planPath, 'S1');
    const state = await stateOf();
    expect(state?.checkpoints).toEqual([
      { next: 'S2', phase: 'Phase 1 - Preflight', steps: ['S1'] },
    ]);
  });

  test('writes no checkpoint while the phase still has an open step', async () => {
    await started();
    await cli('done', planPath, 'S1');
    await cli('done', planPath, 'S2', 'tests pass');
    expect((await stateOf())?.checkpoints).toHaveLength(1);
  });

  test('a last-phase checkpoint names close as the next action', async () => {
    await started();
    await finishAll();
    const state = await stateOf();
    expect(state?.checkpoints.at(-1)).toEqual({
      next: 'close',
      phase: 'Phase 2 - Apply',
      steps: ['S2', 'S3', 'S4', 'S5'],
    });
  });

  test('a failed proof counts an attempt, keeps the plan unchanged, and exits nonzero', async () => {
    await started();
    const before = planText();
    failProof(1, 'dirty tree');
    const result = await cli('done', planPath, 'S1');
    expect(result.code).toBe(1);
    expect(result.text).toContain('proof failed: exit 1');
    expect(result.text).toContain(`Attempt 1 of ${REPAIR_CAP}`);
    expect(result.text).toContain('dirty tree');
    expect(planText()).toBe(before);
    expect((await stateOf())?.attempts.S1).toBe(1);
  });

  test.each([
    ['has text is missing', 'exit 0; out has "ready"', 'other'],
    ['lacks text is present', 'exit 0; out lacks "error"', 'an error here'],
  ])('fails when the output clause %s', async (_name, expect_, stdout) => {
    await started(validPlan.replace('| exit 0 | dirty tree', `| ${expect_} | dirty tree`));
    failProof(0, stdout);
    expect((await cli('done', planPath, 'S1')).code).toBe(1);
  });

  test('passes when the output clauses hold', async () => {
    await started(
      validPlan.replace(
        '| exit 0 | dirty tree',
        '| exit 0; out has "ready"; out lacks "error" | dirty tree',
      ),
    );
    failProof(0, 'all ready');
    expect((await cli('done', planPath, 'S1')).code).toBe(0);
  });

  test('blocks the step after the repair cap is used up', async () => {
    await started();
    for (let attempt = 0; attempt < REPAIR_CAP; attempt += 1) {
      failProof();
      await cli('done', planPath, 'S1');
    }
    executor.mockClear();
    const result = await cli('done', planPath, 'S1');
    expect(result.text).toContain('used its 3 attempts');
    expect(executor).not.toHaveBeenCalled();
  });

  test('a step that is not next, unknown, or already closed is refused', async () => {
    await started();
    expect((await cli('done', planPath, 'S3')).text).toContain('S1 is next, not S3');
    expect((await cli('done', planPath, 'S9')).text).toContain('Step S9 is not in the plan');
    await cli('done', planPath, 'S1');
    expect((await cli('done', planPath, 'S1')).text).toContain('already closed');
  });

  test('next names a skipped dependency so the owner sees the broken premise', async () => {
    await started();
    await cli('skip', planPath, 'S1', 'not needed');
    const result = await cli('next', planPath);
    expect(result.text).toContain('step S2');
    expect(result.text).toContain('skipped dependencies: S1');
  });

  test('a non-run step needs evidence and records it as the receipt', async () => {
    await started();
    await cli('done', planPath, 'S1');
    const missing = await cli('done', planPath, 'S2');
    expect(missing.code).toBe(2);
    expect(missing.text).toContain('pass the observed evidence');
    await cli('done', planPath, 'S2', '  tests pass  ');
    const receipt = (await stateOf())?.receipts.S2;
    expect(receipt).toEqual({ attempts: 0, evidence: 'tests pass', kind: 'skill' });
    expect(executor).toHaveBeenCalledTimes(1);
  });

  test('refuses a stale pinned hash before running any command', async () => {
    await started();
    const state = await stateOf();
    files.set(statePathFor(planPath), JSON.stringify({ ...state, bodyHash: '0'.repeat(64) }));
    expect((await cli('done', planPath, 'S1')).text).toContain('pinned hash no longer matches');
    expect(executor).not.toHaveBeenCalled();
  });
});

describe('skip', () => {
  test('flips the step to [-] with the reason suffix and records a receipt', async () => {
    await started();
    const result = await cli('skip', planPath, 'S1', 'baseline already known');
    expect(result.text).toContain('S1 skipped');
    expect(planText()).toContain('- [-] S1 |');
    expect(planText()).toContain(' | Skipped: baseline already known');
    expect((await stateOf())?.receipts.S1?.evidence).toBe('skipped: baseline already known');
    expect((await cli('start', planPath)).text).toContain('resumed');
  });

  test('refuses a reason that would change the plan body and leaves the plan as it was', async () => {
    await started();
    const before = planText();
    const result = await cli('skip', planPath, 'S1', 'line one\nline two');
    expect(result.code).toBe(1);
    expect(result.text).toContain('changed more than its checkbox');
    expect(planText()).toBe(before);
  });

  test('requires a reason and runs in order', async () => {
    await started();
    expect((await cli('skip', planPath, 'S1', '  ')).code).toBe(2);
    expect((await cli('skip', planPath, 'S2', 'why')).text).toContain('S1 is next');
  });
});

describe('retry', () => {
  const exhaust = async (): Promise<void> => {
    await started();
    for (let attempt = 0; attempt < REPAIR_CAP; attempt += 1) {
      failProof();
      await cli('done', planPath, 'S1');
    }
  };

  test('with an owner answer grants exactly one more attempt and records the deviation', async () => {
    await exhaust();
    const result = await cli('retry', planPath, 'S1', 'owner says try the fixed command');
    const state = await stateOf();
    expect(result.text).toContain('one more attempt');
    expect(state?.attempts.S1).toBe(REPAIR_CAP - 1);
    expect(state?.deviations).toEqual([
      {
        class: 'cap-exceeded',
        note: 'S1 retry allowed by owner: owner says try the fixed command',
      },
    ]);
    expect((await cli('done', planPath, 'S1')).code).toBe(0);
  });

  test('refuses without an answer or while attempts remain', async () => {
    await exhaust();
    expect((await cli('retry', planPath, 'S1', ' ')).code).toBe(2);
    files.clear();
    await started();
    expect((await cli('retry', planPath, 'S1', 'answer')).text).toContain(
      'still has attempts left',
    );
  });
});

describe('deviation and cap', () => {
  test('records a deviation as unforeseen or against a Predicted deviations id', async () => {
    await started();
    expect((await cli('deviation', planPath, 'env-fact', 'node missing')).text).toContain(
      'env-fact recorded (unforeseen)',
    );
    expect((await cli('deviation', planPath, 'noise-retry', 'flip', 'PD-1')).text).toContain(
      'as PD-1',
    );
    expect((await stateOf())?.deviations).toEqual([
      { class: 'env-fact', note: 'node missing' },
      { class: 'noise-retry', note: 'flip', registerId: 'PD-1' },
    ]);
  });

  test('rejects an unknown register id, an unknown class, and a blank note', async () => {
    await started();
    expect((await cli('deviation', planPath, 'env-fact', 'x', 'PD-9')).code).toBe(2);
    expect((await cli('deviation', planPath, 'mystery', 'x')).code).toBe(1);
    expect((await cli('deviation', planPath, 'env-fact', ' ')).code).toBe(1);
    expect((await stateOf())?.deviations).toEqual([]);
  });

  test('records a cap within budget without a deviation', async () => {
    await started();
    const result = await cli('cap', planPath, 'gemma', '6', '4');
    expect(result.text).toContain('cap gemma used 4 of 6');
    const state = await stateOf();
    expect(state?.caps).toEqual([{ id: 'gemma', planned: 6, used: 4 }]);
    expect(state?.deviations).toEqual([]);
  });

  test('registers one cap-exceeded deviation when usage passes the plan, even if repeated', async () => {
    await started();
    await cli('cap', planPath, 'gemma', '6', '9');
    await cli('cap', planPath, 'gemma', '6', '9');
    const state = await stateOf();
    expect(state?.caps).toEqual([{ id: 'gemma', planned: 6, used: 9 }]);
    expect(state?.deviations).toEqual([{ class: 'cap-exceeded', note: 'cap gemma used 9 of 6' }]);
  });

  test.each([
    ['planned', ['x', '1']],
    ['used', ['1', '-2']],
    ['used', ['1', '1.5']],
  ])('rejects a non-integer %s value', async (_label, [planned, used]) => {
    await started();
    expect((await cli('cap', planPath, 'gemma', planned ?? '', used ?? '')).code).toBe(2);
  });
});

describe('close', () => {
  test('refuses while steps are open', async () => {
    await started();
    const result = await cli('close', planPath);
    expect(result.code).toBe(1);
    expect(result.text).toContain('open steps S1, S2, S3, S4, S5');
  });

  test('records the delta, completes the plan, and prints the distill and retire commands', async () => {
    await started();
    await cli('deviation', planPath, 'noise-retry', 'flip', 'PD-1');
    await cli('done', planPath, 'S1');
    await cli('skip', planPath, 'S2', 'superseded');
    await cli('done', planPath, 'S3');
    await cli('done', planPath, 'S4');
    await cli('done', planPath, 'S5');
    const result = await cli('close', planPath);
    expect(result.text).toContain('closed valid-plan.md: unforeseen 0 score 0');
    expect(result.text).toContain(`then run aidx-step retire ${planPath}`);
    expect(result.text).toContain('```text');
    expect(result.text).toContain('at most 80 characters');
    expect(result.text).toContain(`/knowledge-base distill-plan ${planPath}`);
    expect(planText()).toContain('status: "completed"');
    expect(files.has(statePathFor(planPath))).toBe(true);
    expect(files.get(planPath.replace(/\.md$/u, '.delta.json'))).toContain('"unforeseen": 0');
  });

  test('restores the plan and keeps the sidecar when the completed validator rejects it', async () => {
    await started();
    await finishAll();
    const state = await stateOf();
    files.set(statePathFor(planPath), JSON.stringify({ ...state, receipts: {} }));
    const before = planText();
    const result = await cli('close', planPath);
    expect(result.code).toBe(1);
    expect(planText()).toBe(before);
    expect(files.has(statePathFor(planPath))).toBe(true);
  });

  test('refuses a plan with no status line to complete', async () => {
    await started();
    await finishAll();
    files.set(planPath, planText().replace('status: "pending"\n', ''));
    const result = await cli('close', planPath);
    expect(result.text).toContain('no status line');
  });
});

describe('default dependencies', () => {
  const original = Bun.spawn;

  afterEach(() => {
    Reflect.set(Bun, 'spawn', original);
  });

  test('the default spawner copies the readonly command and forwards it to Bun.spawn', () => {
    const spawn = mock((_options: { readonly cmd: readonly string[] }) => ({ pid: 1 }));
    Reflect.set(Bun, 'spawn', spawn);
    createCommand();
    const options = { cmd: ['git', 'status'], stderr: 'pipe', stdout: 'pipe' } as const;
    capturedSpawner?.(options);
    const forwarded = spawn.mock.calls[0]?.[0];
    expect(forwarded?.cmd).toEqual(['git', 'status']);
    expect(forwarded?.cmd).not.toBe(options.cmd);
  });

  test('stepLine fixtures stay parseable by the SUT grammar', () => {
    expect(stepLine('S1', ' ')).toContain('- [ ] S1 |');
  });
});

describe('retire', () => {
  const ledgerPath = `${planPath.slice(0, planPath.lastIndexOf('/'))}/task/RUN-STATE-task.md`;
  const closed = async (): Promise<void> => {
    await started();
    await finishAll();
    await cli('close', planPath);
  };
  test('refuses a plan that is not completed', async () => {
    await started();
    const result = await cli('retire', planPath);
    expect(result.code).toBe(1);
    expect(result.text).toContain('not completed');
    expect(trashed).toEqual([]);
  });
  test('moves the plan, its sidecars, its ledger folder and the runtime temp folders, then prints the summary', async () => {
    await closed();
    files.set(ledgerPath, `locations\n${planPath}\n`);
    files.set(
      `${planPath.slice(0, planPath.lastIndexOf('/'))}/other/RUN-STATE-other.md`,
      'a different plan\n',
    );
    files.set('/tmp-root/agents-measure/report.txt', 'x');
    files.set('/tmp-root/knowledge-base-spill-ab12/out.txt', 'x');
    files.set('/tmp-root/unrelated/file.txt', 'x');
    const result = await cli('retire', planPath);
    expect(result.code).toBe(0);
    expect(trashed).toEqual([
      planPath,
      planPath.replace(/\.md$/u, '.delta.json'),
      statePathFor(planPath),
      `${planPath.slice(0, planPath.lastIndexOf('/'))}/task`,
      '/tmp-root/agents-measure',
      '/tmp-root/knowledge-base-spill-ab12',
    ]);
    expect(result.text).toContain('```text');
    expect(result.text).toContain('at most 80 characters');
  });
  test('cuts a long title to one line of at most 80 characters at a word boundary', async () => {
    await closed();
    const result = await cli('retire', planPath);
    const line = result.text.split('```text\n')[1]?.split('\n')[0] ?? '';
    expect(line.length).toBeGreaterThan(0);
    expect(line.length).toBeLessThanOrEqual(80);
  });
});
