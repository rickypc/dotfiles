import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import type { CommandBody, CommandDeclaration } from '../../utils/cli/declaration.js';
import { runMain } from '../../utils/cli/index.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import { type FileSystem, nodeFileSystem, readText, writeText } from '../../utils/filesystem.js';
import {
  buildObservations,
  type PlanState,
  readState,
  recordAttempt,
  recordCap,
  recordCheckpoint,
  recordDeviation,
  recordReceipt,
  seedFromPlan,
  statePathFor,
  writeState,
} from '../../utils/plans/state.js';
import {
  agentsRootOf,
  flipCheckbox,
  normalizedBodyHash,
  type PlanStep,
  parseRunExpect,
  parseWorkflowSteps,
  tokenize,
} from '../../utils/plans/steps.js';
import { type CommandExecutor, createBunExecutor } from '../../utils/process.js';
import { defaultMoveSourceToTrash } from '../knowledge-base/trash.js';
import { validateAidpPlan } from './aidp-validator.js';
import { validateAidxCompletedPlan } from './aidx-completed-validator.js';
import { buildDeltaRecord, deltaPathFor, renderDelta } from './aidx-delta.js';
import { planTitle, retire, retireTargets, summaryBlock } from './aidx-retire.js';

interface Session {
  readonly agentsRoot: string;
  readonly plan: string;
  readonly planPath: string;
  readonly state: PlanState;
  readonly steps: readonly PlanStep[];
}

export interface StepDependencies {
  readonly executor: CommandExecutor;
  readonly fileSystem: FileSystem;
  readonly moveToTrash: (path: string) => Promise<string>;
  readonly temporaryRoot: string;
}

export const REPAIR_CAP = 3;
// A run step owns whatever its Do command costs. The executor's five-minute default kills a GPU
// class step (a full catalog record measures sixteen skills through the host and then diagnoses the
// failures, which measures about seventy-five minutes), so a run step carries its own budget.
export const RUN_STEP_TIMEOUT_MS = 2 * 60 * 60 * 1000;

const FRONTMATTER_STATUS = /^status:.*$/mu;
// Steps are re-parsed and validated on every verb, so a run step always has a command and an
// Expect; the fail-closed fallback exists only to satisfy the type and can never match an exit.
const NEVER_MATCH = { exit: -1, has: [], lacks: [] } as const;
const PATH_MESSAGE = 'Plan path must be absolute, end in .md, and live under .agents/plans/.';
const REGISTER_ID = /^\|\s*(PD-\d+)\s*\|/gmu;

const argAt = (positionals: readonly string[], index: number): string => positionals[index] ?? '';

const checkPlanPath = (planPath: string): string => {
  if (
    !planPath.startsWith('/')
    || !planPath.endsWith('.md')
    || !planPath.includes('/.agents/plans/')
  ) {
    throw new UsageError(PATH_MESSAGE);
  }
  return planPath;
};

const completedContent = (plan: string): string => {
  if (!FRONTMATTER_STATUS.test(plan)) {
    throw new Error('Plan frontmatter has no status line to complete.');
  }
  return plan.replace(FRONTMATTER_STATUS, 'status: "completed"');
};

const count = (value: string, label: string): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0) {
    throw new UsageError(`${label} must be a non-negative integer.`);
  }
  return parsed;
};

const isOpen = (step: PlanStep): boolean => step.mark === ' ';

const loadSession = async (fileSystem: FileSystem, rawPath: string): Promise<Session> => {
  const planPath = checkPlanPath(rawPath);
  const plan = await readText(fileSystem, planPath);
  const state = await readState(fileSystem, planPath);
  if (state === undefined) {
    throw new Error(`No state sidecar for ${planPath}; run the start verb first.`);
  }
  if (normalizedBodyHash(plan) !== state.bodyHash) {
    throw new Error('The plan body changed since start; the pinned hash no longer matches.');
  }
  const agentsRoot = agentsRootOf(planPath);
  const parsed = parseWorkflowSteps(plan, agentsRoot);
  if (parsed.issues.length > 0) {
    throw new Error(`Plan steps are malformed:\n${parsed.issues.join('\n')}`);
  }
  return { agentsRoot, plan, planPath, state, steps: parsed.steps };
};

const nextOpen = (session: Session): PlanStep | undefined => session.steps.find(isOpen);

const outputOk = (
  clauses: NonNullable<ReturnType<typeof parseRunExpect>>,
  code: number,
  out: string,
) =>
  code === clauses.exit
  && clauses.has.every((text) => out.includes(text))
  && clauses.lacks.every((text) => !out.includes(text));

const requireAttemptBudget = (session: Session, step: PlanStep): void => {
  if ((session.state.attempts[step.id] ?? 0) >= REPAIR_CAP) {
    throw new Error(
      `Step ${step.id} used its ${REPAIR_CAP} attempts; stop and ask the owner, then record the answer with the retry verb.`,
    );
  }
};

const requireOpenStep = (session: Session, stepId: string): PlanStep => {
  const step = session.steps.find((candidate) => candidate.id === stepId);
  if (step === undefined) {
    throw new Error(`Step ${stepId} is not in the plan.`);
  }
  if (!isOpen(step)) {
    throw new Error(`Step ${stepId} is already closed.`);
  }
  const first = nextOpen(session);
  if (first?.id !== stepId) {
    throw new Error(`Steps run in order: ${first?.id ?? 'none'} is next, not ${stepId}.`);
  }
  return step;
};

const runCap = async (
  fileSystem: FileSystem,
  planPath: string,
  id: string,
  plannedText: string,
  usedText: string,
): Promise<string> => {
  const planned = count(plannedText, 'planned');
  const used = count(usedText, 'used');
  const session = await loadSession(fileSystem, planPath);
  let state = recordCap(session.state, id, planned, used);
  const note = `cap ${id} used ${used} of ${planned}`;
  if (used > planned && !state.deviations.some((deviation) => deviation.note === note)) {
    state = recordDeviation(state, 'cap-exceeded', note);
  }
  await writeState(fileSystem, session.planPath, state);
  return note;
};

const runClose = async (deps: StepDependencies, planPath: string): Promise<string> => {
  const session = await loadSession(deps.fileSystem, planPath);
  const open = session.steps.filter(isOpen).map((step) => step.id);
  if (open.length > 0) {
    throw new Error(`Cannot close: open steps ${open.join(', ')}.`);
  }
  const planName = planPath.slice(planPath.lastIndexOf('/') + 1);
  const record = buildDeltaRecord(session.plan, planName, buildObservations(session.state));
  await writeText(deps.fileSystem, deltaPathFor(planPath), renderDelta(record));
  const completed = completedContent(session.plan);
  await writeText(deps.fileSystem, planPath, completed);
  try {
    validateAidxCompletedPlan(completed, planPath, session.state);
  } catch (error) {
    await writeText(deps.fileSystem, planPath, session.plan);
    throw error;
  }
  return [
    `closed ${planName}: unforeseen ${record.unforeseen} score ${record.score}`,
    `next: /knowledge-base distill-plan ${planPath}, capture each lesson, then run aidx-step retire ${planPath}`,
    ...summaryBlock(planTitle(completed)),
  ].join('\n');
};

const runDeviation = async (
  fileSystem: FileSystem,
  planPath: string,
  deviationClass: string,
  note: string,
  registerId: string | undefined,
): Promise<string> => {
  const session = await loadSession(fileSystem, planPath);
  const known = new Set([...session.plan.matchAll(REGISTER_ID)].map((match) => match[1]));
  if (registerId !== undefined && !known.has(registerId)) {
    throw new UsageError(`Register id ${registerId} is not a Predicted deviations row.`);
  }
  const state = recordDeviation(session.state, deviationClass, note, registerId);
  await writeState(fileSystem, session.planPath, state);
  return `deviation ${deviationClass} recorded${registerId === undefined ? ' (unforeseen)' : ` as ${registerId}`}`;
};

const runRetire = async (deps: StepDependencies, planPath: string): Promise<string> => {
  const session = await loadSession(deps.fileSystem, planPath);
  if (!/^status:\s*"?completed"?\s*$/mu.test(session.plan)) {
    throw new Error('Cannot retire: the plan is not completed; run close first.');
  }
  validateAidxCompletedPlan(session.plan, planPath, session.state);
  const target = await retireTargets(
    deps,
    planPath,
    [deltaPathFor(planPath), statePathFor(planPath)],
    planTitle(session.plan),
  );
  return retire(deps, target);
};

const runRetry = async (
  fileSystem: FileSystem,
  planPath: string,
  stepId: string,
  answer: string,
): Promise<string> => {
  if (!answer.trim()) {
    throw new UsageError('A retry needs the recorded owner answer.');
  }
  const session = await loadSession(fileSystem, planPath);
  const step = requireOpenStep(session, stepId);
  if ((session.state.attempts[step.id] ?? 0) < REPAIR_CAP) {
    throw new Error(`Step ${step.id} still has attempts left; run done again instead.`);
  }
  const reopened: PlanState = {
    ...session.state,
    attempts: { ...session.state.attempts, [step.id]: REPAIR_CAP - 1 },
  };
  const state = recordDeviation(
    reopened,
    'cap-exceeded',
    `${step.id} retry allowed by owner: ${answer.trim()}`,
  );
  await writeState(fileSystem, session.planPath, state);
  return `${step.id} has one more attempt`;
};

const runStart = async (fileSystem: FileSystem, rawPath: string): Promise<string> => {
  const planPath = checkPlanPath(rawPath);
  const plan = await readText(fileSystem, planPath);
  validateAidpPlan(plan, planPath, { resume: true });
  const existing = await readState(fileSystem, planPath);
  if (existing !== undefined) {
    if (existing.bodyHash !== normalizedBodyHash(plan)) {
      throw new Error('The plan body changed since the first start; refusing to continue.');
    }
    return `resumed ${planPath}`;
  }
  await writeState(fileSystem, planPath, seedFromPlan(plan));
  return `started ${planPath}`;
};

const runStatus = async (fileSystem: FileSystem, planPath: string): Promise<string> => {
  const session = await loadSession(fileSystem, planPath);
  const phases = [...new Set(session.steps.map((step) => step.phase))];
  const lines = phases.map((phase) => {
    const inPhase = session.steps.filter((step) => step.phase === phase);
    const closed = inPhase.filter((step) => !isOpen(step)).length;
    return `${phase || 'no phase'}: ${closed}/${inPhase.length}`;
  });
  return [...lines, `next: ${nextOpen(session)?.id ?? 'close'}`].join('\n');
};

const sha256 = (value: string): string => createHash('sha256').update(value).digest('hex');

const runProof = async (
  deps: StepDependencies,
  session: Session,
  step: PlanStep,
): Promise<{ readonly evidence: string; readonly outputHash: string }> => {
  const [executable = '', ...args] = tokenize(step.command) ?? [];
  const expected = parseRunExpect(step.fields.Expect ?? '') ?? NEVER_MATCH;
  const result = await deps.executor({
    args,
    command: executable,
    cwd: session.agentsRoot,
    timeoutMs: RUN_STEP_TIMEOUT_MS,
  });
  const output = `${result.stdout}${result.stderr}`;
  if (!outputOk(expected, result.code, output)) {
    const attempted = recordAttempt(session.state, step.id);
    await writeState(deps.fileSystem, session.planPath, attempted);
    throw new Error(
      `Step ${step.id} proof failed: exit ${result.code}, expected ${step.fields.Expect}. Attempt ${attempted.attempts[step.id]} of ${REPAIR_CAP}.\n${output.slice(-2000)}`,
    );
  }
  return { evidence: `exit ${result.code}`, outputHash: sha256(output) };
};

const doneProof = async (
  deps: StepDependencies,
  session: Session,
  step: PlanStep,
  evidence: string,
): Promise<PlanState> => {
  if (step.kind === 'run') {
    const proof = await runProof(deps, session, step);
    return recordReceipt(session.state, step.id, {
      attempts: session.state.attempts[step.id] ?? 0,
      kind: 'run',
      ...proof,
    });
  }
  if (!evidence.trim()) {
    throw new UsageError(`Step ${step.id} is ${step.kind}; pass the observed evidence text.`);
  }
  return recordReceipt(session.state, step.id, {
    attempts: session.state.attempts[step.id] ?? 0,
    evidence: evidence.trim(),
    kind: step.kind,
  });
};

const showMessage = (data: string): string => data;

const body = (
  summary: string,
  positionals: string,
  arity: readonly [number, number],
  run: CommandBody<string>['run'],
): CommandBody<string> => ({ arity, positionals, renderText: showMessage, run, summary });

const skippedDependencies = (session: Session, step: PlanStep): readonly string[] =>
  (step.fields.Dep ?? '')
    .split(',')
    .map((dep) => dep.trim())
    .filter((dep) => session.steps.some((other) => other.id === dep && other.mark === '-'));

const describeStep = (session: Session, step: PlanStep): string => {
  const skipped = skippedDependencies(session, step);
  const fields = Object.entries(step.fields).map(([name, value]) => `${name}: ${value}`);
  return [
    `step ${step.id} (${step.phase || 'no phase'}) kind ${step.kind}`,
    ...fields,
    skipped.length > 0 ? `skipped dependencies: ${skipped.join(', ')}` : 'dependencies: closed',
    `attempts: ${session.state.attempts[step.id] ?? 0} of ${REPAIR_CAP}`,
  ].join('\n');
};

const runNext = async (fileSystem: FileSystem, planPath: string): Promise<string> => {
  const session = await loadSession(fileSystem, planPath);
  const step = nextOpen(session);
  return step === undefined ? 'no open step; run the close verb' : describeStep(session, step);
};

const withCheckpoint = (
  session: Session,
  plan: string,
  state: PlanState,
  step: PlanStep,
): PlanState => {
  const steps = parseWorkflowSteps(plan, session.agentsRoot).steps;
  const inPhase = steps.filter((candidate) => candidate.phase === step.phase);
  if (inPhase.some(isOpen)) {
    return state;
  }
  const next = steps.find(isOpen);
  return recordCheckpoint(state, {
    next: next?.id ?? 'close',
    phase: step.phase,
    steps: inPhase.map((candidate) => candidate.id),
  });
};

const commitFlip = async (
  fileSystem: FileSystem,
  session: Session,
  step: PlanStep,
  flipped: string,
  state: PlanState,
): Promise<void> => {
  if (normalizedBodyHash(flipped) !== session.state.bodyHash) {
    throw new Error(
      `Flipping ${step.id} changed more than its checkbox; the plan was not written.`,
    );
  }
  await writeText(fileSystem, session.planPath, flipped);
  await writeState(fileSystem, session.planPath, withCheckpoint(session, flipped, state, step));
};

const runDone = async (
  deps: StepDependencies,
  planPath: string,
  stepId: string,
  evidence: string,
): Promise<string> => {
  const session = await loadSession(deps.fileSystem, planPath);
  const step = requireOpenStep(session, stepId);
  requireAttemptBudget(session, step);
  const state = await doneProof(deps, session, step, evidence);
  await commitFlip(deps.fileSystem, session, step, flipCheckbox(session.plan, step.id, 'x'), state);
  return `${step.id} done`;
};

const runSkip = async (
  deps: StepDependencies,
  planPath: string,
  stepId: string,
  reason: string,
): Promise<string> => {
  if (!reason.trim()) {
    throw new UsageError('A skip needs a reason.');
  }
  const session = await loadSession(deps.fileSystem, planPath);
  const step = requireOpenStep(session, stepId);
  const state = recordReceipt(session.state, step.id, {
    attempts: session.state.attempts[step.id] ?? 0,
    evidence: `skipped: ${reason.trim()}`,
    kind: step.kind,
  });
  await commitFlip(
    deps.fileSystem,
    session,
    step,
    flipCheckbox(session.plan, step.id, '-', reason),
    state,
  );
  return `${step.id} skipped`;
};

export const createCommand = (
  overrides: Partial<StepDependencies> = {},
): CommandDeclaration<string> => {
  const deps: StepDependencies = {
    executor: createBunExecutor((options) => Bun.spawn({ ...options, cmd: [...options.cmd] })),
    fileSystem: nodeFileSystem,
    moveToTrash: defaultMoveSourceToTrash,
    temporaryRoot: tmpdir(),
    ...overrides,
  };
  const fs = deps.fileSystem;
  return {
    commands: {
      cap: body(
        'Record planned and used units of one cap.',
        '<plan> <cap-id> <planned> <used>',
        [4, 4],
        (input) =>
          runCap(
            fs,
            argAt(input.positionals, 0),
            argAt(input.positionals, 1),
            argAt(input.positionals, 2),
            argAt(input.positionals, 3),
          ),
      ),
      close: body('Close a fully executed plan and record its delta.', '<plan>', [1, 1], (input) =>
        runClose(deps, argAt(input.positionals, 0)),
      ),
      deviation: body(
        'Record one deviation with an optional Predicted deviations id.',
        '<plan> <class> <note> [register-id]',
        [3, 4],
        (input) =>
          runDeviation(
            fs,
            argAt(input.positionals, 0),
            argAt(input.positionals, 1),
            argAt(input.positionals, 2),
            input.positionals[3],
          ),
      ),
      done: body('Prove and close the next step.', '<plan> <step-id> [evidence]', [2, 3], (input) =>
        runDone(
          deps,
          argAt(input.positionals, 0),
          argAt(input.positionals, 1),
          argAt(input.positionals, 2),
        ),
      ),
      next: body('Print the next open step and its dependency state.', '<plan>', [1, 1], (input) =>
        runNext(fs, argAt(input.positionals, 0)),
      ),
      retire: body(
        'Move a closed plan, its sidecars, its ledger folder and the runtime temp folders to the trash; print the change summary.',
        '<plan>',
        [1, 1],
        (input) => runRetire(deps, argAt(input.positionals, 0)),
      ),
      retry: body(
        'Allow one more attempt after a recorded owner answer.',
        '<plan> <step-id> <owner-answer>',
        [3, 3],
        (input) =>
          runRetry(
            fs,
            argAt(input.positionals, 0),
            argAt(input.positionals, 1),
            argAt(input.positionals, 2),
          ),
      ),
      skip: body(
        'Skip the next step with a reason.',
        '<plan> <step-id> <reason>',
        [3, 3],
        (input) =>
          runSkip(
            deps,
            argAt(input.positionals, 0),
            argAt(input.positionals, 1),
            argAt(input.positionals, 2),
          ),
      ),
      start: body(
        'Validate a plan, pin its body hash, and write the state sidecar.',
        '<plan>',
        [1, 1],
        (input) => runStart(fs, argAt(input.positionals, 0)),
      ),
      status: body('Print step counts per phase.', '<plan>', [1, 1], (input) =>
        runStatus(fs, argAt(input.positionals, 0)),
      ),
    },
    script: 'scripts/plans/aidx-step.ts',
    summary: 'Run one AIDX plan step by step from the command line.',
  };
};

export const command = createCommand();

void runMain(command, import.meta.main);
