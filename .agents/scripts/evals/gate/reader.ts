import path from 'node:path';
import type { Measurement } from '../engine/decide.js';
import type { Fingerprint } from '../engine/target.js';
import {
  DOCUMENT_READER_VERSION,
  isNoAdapterFailure,
  MAX_NEW_TOKENS,
  MODEL_REVISION,
  READER_VERSION,
  ROUTER_MAX_NEW_TOKENS,
  ROUTER_VERSION,
  VENDORED_BUNDLE_SHA256,
} from '../reader/index.js';
import type { GateDependencies } from './index.js';
import type { GateTarget } from './paths.js';
import { assertNotRejected, preflightFlags } from './preflight.js';

export interface Measured {
  readonly answers: string;
  readonly bundle: string;
  readonly measurement: Measurement;
  readonly rawReplies: string;
  readonly readerLog: string;
  readonly work: string;
}

// The router reads every description, so one catalog hash stales the routing receipt.
export const catalogSha = async (
  deps: GateDependencies,
  skills: readonly string[],
): Promise<string | undefined> => {
  const first = skills[0];
  if (first === undefined) {
    return undefined;
  }
  const built = await deps.executor({
    args: [
      path.join(deps.toolsRoot, 'scripts', 'evals', 'index.ts'),
      '--format',
      'text',
      'skill',
      'train',
      'bundle',
      path.join(deps.agentsRoot, 'skills', first),
    ],
    command: 'bun',
  });
  try {
    return built.code === 0
      ? deps.sha256(JSON.stringify((JSON.parse(built.stdout) as { catalog: unknown }).catalog))
      : undefined;
  } catch {
    return undefined;
  }
};

/** The answerer a receipt is recorded against: the reader build, or the router build for routing. */
export const currentFingerprint = (routing = false): Fingerprint => ({
  bundleSha256: VENDORED_BUNDLE_SHA256,
  maxNewTokens: routing ? ROUTER_MAX_NEW_TOKENS : MAX_NEW_TOKENS,
  modelRevision: MODEL_REVISION,
  readerVersion: routing ? `${READER_VERSION}+${ROUTER_VERSION}` : DOCUMENT_READER_VERSION,
});

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const measurementOf = (stdout: string): Measurement => {
  const parsed: unknown = JSON.parse(stdout);
  const measurement = isRecord(parsed) ? parsed.measurement : undefined;
  const train = isRecord(measurement) ? measurement.trainQueries : undefined;
  const validation = isRecord(measurement) ? measurement.validation : undefined;
  if (!Array.isArray(train) || !isRecord(validation)) {
    throw new Error('train measure returned no trainQueries or validation.');
  }
  const entries = train as readonly { readonly id: string; readonly passed: boolean }[];
  return {
    trainFailed: entries.filter((entry) => !entry.passed).map((entry) => entry.id),
    trainPassed: entries.filter((entry) => entry.passed).map((entry) => entry.id),
    validationPassed: Number(validation.passedQueries),
    validationTotal: Number(validation.totalQueries),
  };
};

const readerFailureDetails = (stdout: string, stderr: string): string => {
  const text = stdout.trim();
  const details = text.startsWith('{') ? text : stderr.trim() || text;
  return details.slice(0, 500) || '(no output captured)';
};

export const measureDocument = async (
  target: GateTarget,
  deps: GateDependencies,
  hostPath?: string,
): Promise<Measured> => {
  const work = await deps.makeTempDir();
  const set = target.skill
    ? path.join(deps.agentsRoot, 'skills', target.skill)
    : path.join(deps.agentsRoot, target.setPath);
  const script = (name: string): string => path.join(deps.toolsRoot, 'scripts', name);
  const bundle = path.join(work, 'bundle.json');
  const answers = path.join(work, 'answers.jsonl');
  const rawReplies = path.join(work, 'raw-replies.jsonl');
  const built = await deps.executor({
    args: [script('evals/index.ts'), '--format', 'text', 'skill', 'train', 'bundle', set],
    command: 'bun',
  });
  if (built.code !== 0) {
    throw new Error(`train bundle failed: ${built.stderr.trim()}`);
  }
  await deps.writeText(bundle, built.stdout);
  const read = await deps.executor({
    args: [
      script('evals/reader/index.ts'),
      ...(hostPath === undefined ? [] : ['--host', hostPath]),
      '--raw-replies',
      rawReplies,
      ...preflightFlags(target, deps.agentsRoot),
      bundle,
      answers,
    ],
    command: 'bun',
    timeoutMs: 20 * 60 * 1000,
  });
  assertNotRejected(read.code, read.stderr);
  if (read.code !== 0) {
    const hint = isNoAdapterFailure(read.stdout)
      ? ' (no GPU adapter: run this command outside the sandbox)'
      : '';
    const details = readerFailureDetails(read.stdout, read.stderr);
    throw new Error(`objective reader exited ${read.code}${hint}: ${details}`);
  }
  const measured = await deps.executor({
    args: [
      script('evals/index.ts'),
      '--format',
      'text',
      'skill',
      'train',
      'measure',
      set,
      answers,
      '--measure-only',
      '--ledger-root',
      path.join(work, 'ledger'),
    ],
    command: 'bun',
  });
  if (measured.code !== 0) {
    throw new Error(`train measure failed: ${measured.stderr.trim()}`);
  }
  return {
    answers,
    bundle,
    measurement: measurementOf(measured.stdout),
    rawReplies,
    readerLog: read.stderr,
    work,
  };
};
