import { isRecord } from '../../scripts/evals/engine/shared.js';
import { type CapUse, DEVIATION_CLASSES, type Deviation } from '../../scripts/plans/aidx-delta.js';
import { type FileSystem, readText, writeText } from '../filesystem.js';
import { type CmdKind, normalizedBodyHash, parseWorkflowSteps } from './steps.js';

export interface Checkpoint {
  readonly next: string;
  readonly phase: string;
  readonly steps: readonly string[];
}

export interface Observations {
  readonly caps: readonly CapUse[];
  readonly deviations: readonly Deviation[];
}

export interface PlanState {
  readonly attempts: Readonly<Record<string, number>>;
  readonly bodyHash: string;
  readonly caps: readonly CapUse[];
  readonly checkpoints: readonly Checkpoint[];
  readonly deviations: readonly Deviation[];
  readonly receipts: Readonly<Record<string, StepReceipt>>;
  readonly schemaVersion: 1;
}

export type ReceiptKind = CmdKind | 'legacy';

export interface StepReceipt {
  readonly attempts: number;
  readonly evidence: string;
  readonly kind: ReceiptKind;
  readonly outputHash?: string;
}

const BODY_HASH = /^[0-9a-f]{64}$/u;
const LEGACY_EVIDENCE = 'legacy: seeded from the checkbox state when the runner started';

export const buildObservations = (state: PlanState): Observations => ({
  caps: state.caps,
  deviations: state.deviations,
});

const isState = (value: unknown): value is PlanState =>
  isRecord(value)
  && value.schemaVersion === 1
  && typeof value.bodyHash === 'string'
  && BODY_HASH.test(value.bodyHash)
  && Array.isArray(value.caps)
  && Array.isArray(value.checkpoints)
  && Array.isArray(value.deviations)
  && isRecord(value.receipts)
  && isRecord(value.attempts);

const parseState = (content: string): PlanState => {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    throw new Error('State sidecar must be valid JSON.');
  }
  if (!isState(raw)) {
    throw new Error(
      'State sidecar must be an object with schemaVersion 1, a sha256 bodyHash, and the caps, checkpoints, deviations, receipts, and attempts members.',
    );
  }
  return raw;
};

export const recordAttempt = (state: PlanState, stepId: string): PlanState => ({
  ...state,
  attempts: { ...state.attempts, [stepId]: (state.attempts[stepId] ?? 0) + 1 },
});

export const recordCap = (
  state: PlanState,
  id: string,
  planned: number,
  used: number,
): PlanState => ({
  ...state,
  caps: [...state.caps.filter((cap) => cap.id !== id), { id, planned, used }],
});

export const recordCheckpoint = (state: PlanState, checkpoint: Checkpoint): PlanState => ({
  ...state,
  checkpoints: [...state.checkpoints, checkpoint],
});

export const recordDeviation = (
  state: PlanState,
  deviationClass: string,
  note: string,
  registerId?: string,
): PlanState => {
  const known = DEVIATION_CLASSES.find((candidate) => candidate === deviationClass);
  if (!known) {
    throw new Error(`Deviation class must be one of: ${DEVIATION_CLASSES.join(', ')}.`);
  }
  if (!note.trim()) {
    throw new Error('A deviation needs a non-empty note.');
  }
  const deviation: Deviation = {
    class: known,
    note: note.trim(),
    ...(registerId === undefined ? {} : { registerId }),
  };
  return { ...state, deviations: [...state.deviations, deviation] };
};

export const recordReceipt = (
  state: PlanState,
  stepId: string,
  receipt: StepReceipt,
): PlanState => ({ ...state, receipts: { ...state.receipts, [stepId]: receipt } });

export const seedFromPlan = (plan: string): PlanState => ({
  attempts: {},
  bodyHash: normalizedBodyHash(plan),
  caps: [],
  checkpoints: [],
  deviations: [],
  receipts: Object.fromEntries(
    parseWorkflowSteps(plan)
      .steps.filter((step) => step.mark !== ' ')
      .map((step): [string, StepReceipt] => [
        step.id,
        { attempts: 0, evidence: LEGACY_EVIDENCE, kind: 'legacy' },
      ]),
  ),
  schemaVersion: 1,
});

export const statePathFor = (planPath: string): string => planPath.replace(/\.md$/u, '.state.json');

export const readState = async (
  fileSystem: FileSystem,
  planPath: string,
): Promise<PlanState | undefined> => {
  const path = statePathFor(planPath);
  return (await fileSystem.exists(path)) ? parseState(await readText(fileSystem, path)) : undefined;
};

export const writeState = async (
  fileSystem: FileSystem,
  planPath: string,
  state: PlanState,
): Promise<void> => {
  await writeText(fileSystem, statePathFor(planPath), `${JSON.stringify(state, null, 2)}\n`);
};
