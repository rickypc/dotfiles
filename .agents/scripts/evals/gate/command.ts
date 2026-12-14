import type {
  CommandBody,
  CommandDeclaration,
  ParsedInput,
} from '../../../utils/cli/declaration.js';
import { CliError } from '../../../utils/cli/errors.js';
import { STANDARD_SWITCHES } from '../../../utils/cli/options.js';
import { UsageError } from '../../../utils/cli/usage-error.js';
import type { GateDependencies } from './index.js';

type GateRunner = (args: readonly string[], deps: GateDependencies) => Promise<number>;

type Options = NonNullable<CommandBody<unknown>['options']>;

const candidatesArgs = (input: ParsedInput): readonly string[] | undefined => {
  if (input.values.candidates !== true) {
    if (input.values['dry-run'] === true) {
      throw new UsageError('record --dry-run is only valid with --candidates.');
    }
    return undefined;
  }
  const conflicting = [...RECORD_FLAGS, 'guard-only'].filter(
    (flag) => input.values[flag] !== undefined && input.values[flag] !== false,
  );
  if (input.values['dry-run'] !== true || conflicting.length > 0) {
    throw new UsageError(
      'record --candidates writes no receipt: pass --dry-run and no other record flag.',
    );
  }
  return ['evaluate-batch', ...input.positionals];
};

const gateText = (data: unknown): string =>
  typeof data === 'object' && data !== null && 'output' in data
    ? String(data.output).trimEnd()
    : JSON.stringify(data, null, 2);

const packageArgs = (input: ParsedInput): readonly string[] => {
  if (input.values.package === true) {
    return ['package-check', ...input.positionals];
  }
  if (input.positionals.length > 0) {
    throw new UsageError('verify takes no arguments unless --package is given.');
  }
  return ['verify'];
};

const RECORD_FLAGS = ['allow-equal', 'rebaseline', 'allow-swap'] as const;

const gateBody = (
  name: string,
  summary: string,
  [positionals, min, max]: readonly [string, number, number],
  toArgs: (input: ParsedInput) => readonly string[],
  runGate: GateRunner,
  makeDeps: () => GateDependencies,
  options?: Options,
): CommandBody<unknown> => ({
  arity: [min, max],
  ...(options ? { options } : {}),
  positionals,
  renderText: gateText,
  run: async (input) => {
    const lines: string[] = [];
    const agentsRoot = input.agentsRoot === undefined ? {} : { agentsRoot: input.agentsRoot };
    const deps = { ...makeDeps(), ...agentsRoot, write: (message: string) => lines.push(message) };
    const exitCode = await runGate(toArgs(input), deps);
    const output = lines.join('');
    const data =
      exitCode === 0 && output.startsWith('{') ? JSON.parse(output) : { exitCode, output };
    if (exitCode !== 0) {
      throw new CliError(`instruction-gate ${name} reported failures.`, 1, data);
    }
    return data;
  },
  summary,
});

export const buildCommand = (
  runGate: GateRunner,
  makeDeps: () => GateDependencies,
): CommandDeclaration<unknown> => ({
  commands: {
    calibrate: gateBody(
      'calibrate',
      'Mutate selected atoms, record which probes flip, and with --write store it in the atom maps.',
      ['<owner-id>...', 1, Number.POSITIVE_INFINITY],
      (input) => [
        'calibrate',
        ...input.positionals,
        ...(input.values.write === true ? ['--write'] : []),
      ],
      runGate,
      makeDeps,
      { write: { description: 'Store the measured sensitivity.', type: 'boolean' } },
    ),
    record: gateBody(
      'record',
      'Record receipts for instruction documents or descriptions (descriptions only for the default root); first refreshes the owner atom maps and lists every deterministic finding at once; --dry-run --candidates scores candidate sources and writes no receipt.',
      [
        '[<instruction-path> | descriptions]... | --dry-run --candidates <absolute-request-json> [<absolute-output-json>]',
        0,
        Number.POSITIVE_INFINITY,
      ],
      (input) =>
        candidatesArgs(input) ?? [
          'record',
          ...(input.values['guard-only'] === true ? ['--guard-only'] : []),
          ...RECORD_FLAGS.flatMap((flag) => {
            const value = input.values[flag];
            return typeof value === 'string' ? [`--${flag}`, value] : [];
          }),
          ...input.positionals,
        ],
      runGate,
      makeDeps,
      {
        ...(Object.fromEntries(
          RECORD_FLAGS.map((flag) => [
            flag,
            { description: `Value for --${flag}.`, type: 'string' },
          ]),
        ) as Options),
        candidates: {
          description:
            'With --dry-run, score up to 3 candidate sources per document from a request JSON in one reader run.',
          type: 'boolean',
        },
        'dry-run': STANDARD_SWITCHES['dry-run'],
        'guard-only': {
          description:
            'Reseal the prior measurement over a rewrite that lost no atom; runs no reader.',
          type: 'boolean',
        },
      },
    ),
    verify: gateBody(
      'verify',
      'Verify that every instruction document and the skill description routing have current receipts; --package compares changed documents with HEAD for net token growth and lost atoms.',
      ['[--package [<instruction-path>]...]', 0, Number.POSITIVE_INFINITY],
      packageArgs,
      runGate,
      makeDeps,
      {
        package: {
          description:
            'Compare the changed instruction documents with HEAD instead of verifying receipts.',
          type: 'boolean',
        },
      },
    ),
  },
  script: 'scripts/evals/index.ts',
  summary:
    'Gate instruction documents with never-worse receipts; --agents-root selects a content root.',
});
