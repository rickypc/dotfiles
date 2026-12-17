/**
 * The two verbs that run a command for the caller: `search --all` and `verify`.
 *
 * `search --all` lists every literal match under the root as paged compact `path:line:text` lines,
 * so a caller never needs a shell search. `verify` runs the configured final gate once (the
 * project's `finalGate` in `aidx.json`, otherwise `bun run test`) and returns the exit code with
 * the tail of the output. The caller never chooses the command or its arguments.
 */
import { UsageError } from '../../utils/cli/usage-error.js';
import { type FileSystem, readText } from '../../utils/filesystem.js';
import type { CommandExecutor } from '../../utils/process.js';
export interface GateData {
  readonly command: string;
  readonly exitCode: number;
  readonly ok: boolean;
  readonly tail: readonly string[];
}
export interface SweepData {
  readonly lines: readonly string[];
  readonly page: number;
  readonly pages: number;
  readonly query: string;
  readonly total: number;
}
export interface SweepDependencies {
  readonly executor: CommandExecutor;
  readonly readOptional: (path: string) => Promise<string | undefined>;
}
const DEFAULT_GATE = 'bun run test';
const GATE_TIMEOUT_MS = 30 * 60 * 1000;
const LINE_CHARACTERS = 160;
const PAGE_LINES = 100;
const TAIL_LINES = 30;
const configuredGate = async (root: string, dependencies: SweepDependencies): Promise<string> => {
  const text = await dependencies.readOptional(`${root.replace(/\/$/u, '')}/aidx.json`);
  const gate =
    text === undefined ? undefined : (JSON.parse(text) as { finalGate?: unknown }).finalGate;
  return typeof gate === 'string' && gate.trim() !== '' ? gate.trim() : DEFAULT_GATE;
};
/** Reads a file when it exists and answers undefined when it does not. */
export const optionalReader =
  (fileSystem: FileSystem) =>
  async (path: string): Promise<string | undefined> =>
    (await fileSystem.exists(path)) ? readText(fileSystem, path) : undefined;

export const renderGate = (data: GateData): string =>
  [
    `status: ${data.ok ? 'done' : 'failed'} (verify)`,
    `command: ${data.command}`,
    `exit: ${data.exitCode}`,
    'output:',
    ...data.tail.map((line) => `  ${line}`),
  ].join('\n');
export const renderSweep = (data: SweepData): string =>
  [
    `status: ${data.total > 0 ? 'found' : 'empty'} (search --all)`,
    `matches: ${data.total} for "${data.query}" (page ${data.page} of ${data.pages})`,
    ...(data.lines.length === 0
      ? ['results: none']
      : ['results:', ...data.lines.map((line) => `  ${line}`)]),
  ].join('\n');
export const runGate = async (root: string, dependencies: SweepDependencies): Promise<GateData> => {
  const command = await configuredGate(root, dependencies);
  const [program = '', ...args] = command.split(/\s+/u);
  const result = await dependencies.executor({
    args,
    command: program,
    cwd: root,
    timeoutMs: GATE_TIMEOUT_MS,
  });
  const output = `${result.stdout}\n${result.stderr}`
    .split('\n')
    .filter((line) => line.trim() !== '');
  return { command, exitCode: result.code, ok: result.code === 0, tail: output.slice(-TAIL_LINES) };
};
/** Every literal match under the root, case-insensitive, one compact line each, in pages. */
export const searchAll = async (
  request: { readonly page: number; readonly query: string; readonly root: string },
  dependencies: SweepDependencies,
): Promise<SweepData> => {
  if (!Number.isSafeInteger(request.page) || request.page < 1) {
    throw new UsageError('--page needs a whole number of at least 1.');
  }
  const prefix = `${request.root.replace(/\/$/u, '')}/`;
  const result = await dependencies.executor({
    args: [
      '--no-heading',
      '--line-number',
      '--fixed-strings',
      '--ignore-case',
      '--hidden',
      '--glob',
      '!.git',
      '--glob',
      '!node_modules',
      '--glob',
      '!coverage',
      '--',
      request.query,
      request.root,
    ],
    command: 'rg',
    cwd: request.root,
  });
  if (result.code > 1) {
    throw new Error(`The sweep failed: ${result.stderr.trim() || `exit ${result.code}`}`);
  }
  const matches = result.stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.replace(prefix, '').slice(0, LINE_CHARACTERS));
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_LINES));
  const start = (request.page - 1) * PAGE_LINES;
  return {
    lines: matches.slice(start, start + PAGE_LINES),
    page: request.page,
    pages,
    query: request.query,
    total: matches.length,
  };
};
