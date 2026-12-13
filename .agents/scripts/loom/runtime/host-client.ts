import type { Provenance, ReaderBundle, ReaderDependencies } from './index.js';
import { ReaderError } from './index.js';

// Mirrors the reader exit codes; duplicated to keep this module free of a cycle with index.ts.
const EXIT_CODES = {
  answered: 0,
  failure: 1,
  integrity: 3,
  missingDependency: 4,
  noAdapter: 2,
  rejected: 6,
  tooLong: 5,
} as const;

interface HostAnswerFrame {
  readonly context: { capacity: number; needed: number };
  readonly generationMs: number;
  readonly lines: readonly string[];
  readonly loadMs: number;
  readonly provenance: Provenance;
  readonly rawLines: readonly string[];
  readonly timings: readonly HostQueryTiming[];
  readonly warmupMs: number;
}

interface HostErrorFrame {
  readonly error: { message: string; reason: string };
}

export interface HostQueryTiming {
  readonly firstTokenMs: number;
  readonly totalMs: number;
}

const HOST_ERROR_EXIT: Readonly<Record<string, number>> = {
  failure: EXIT_CODES.failure,
  integrity: EXIT_CODES.integrity,
  'missing-dependency': EXIT_CODES.missingDependency,
  'no-adapter': EXIT_CODES.noAdapter,
  rejected: EXIT_CODES.rejected,
  'too-long': EXIT_CODES.tooLong,
};

const secondsOf = (milliseconds: number): string => `${(milliseconds / 1000).toFixed(3)} s`;

// The host measures its own segments; the embedded path's total also spans answer generation.
const hostGpuLine = (input: HostAnswerFrame): string =>
  `GPU ready; context ${input.context.needed}/${input.context.capacity} tokens; `
  + `answered ${input.lines.length} probes from ${input.timings.length} queries; `
  + `load ${secondsOf(input.loadMs)}, warmup ${secondsOf(input.warmupMs)}, `
  + `total ${secondsOf(input.loadMs + input.warmupMs + input.generationMs)}; last query first token `
  + `${secondsOf(input.timings.at(-1)?.firstTokenMs ?? 0)}, `
  + `total ${secondsOf(input.timings.at(-1)?.totalMs ?? 0)}; `
  + `model revision ${input.provenance.modelRevision}; `
  + `runtime bundle ${input.provenance.bundleSha256}`;

// One request to the model host, answered over its socket: the same rows the embedded path writes.
export const answerThroughHost = async (
  deps: ReaderDependencies,
  hostPath: string,
  bundle: ReaderBundle,
  answersPath: string,
  rawRepliesPath: string | undefined,
): Promise<number> => {
  const connect = deps.connectHost;
  if (connect === undefined) {
    throw new ReaderError(
      'The reader host mode has no connectHost dependency in this environment.',
      EXIT_CODES.missingDependency,
    );
  }
  const client = await connect(hostPath);
  try {
    const frame = (await client.request({ bundle })) as HostAnswerFrame | HostErrorFrame;
    if ('error' in frame) {
      throw new ReaderError(
        frame.error.message,
        HOST_ERROR_EXIT[frame.error.reason] ?? EXIT_CODES.failure,
      );
    }
    await deps.writeText(answersPath, frame.lines.map((line) => `${line}\n`).join(''));
    if (rawRepliesPath !== undefined) {
      await deps.writeText(rawRepliesPath, frame.rawLines.map((line) => `${line}\n`).join(''));
    }
    deps.log(hostGpuLine(frame));
    return EXIT_CODES.answered;
  } finally {
    await client.close();
  }
};
