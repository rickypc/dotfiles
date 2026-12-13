import { type ParseArgsConfig, parseArgs } from 'node:util';
import type {
  CommandBody,
  CommandDeclaration,
  OptionDeclaration,
  OptionValue,
  OutputFormat,
  ParsedInput,
} from './declaration.js';
import { usageText } from './usage.js';
import { UsageError } from './usage-error.js';

interface OptionIndex {
  /** Long names at least one sibling declares as a boolean switch. */
  readonly booleanLong: ReadonlySet<string>;
  /** Long names at least one sibling declares as a value-taking option. */
  readonly valueLong: ReadonlySet<string>;
  /** Short names at least one sibling declares as a value-taking option. */
  readonly valueShort: ReadonlySet<string>;
}

type ParseOptions = NonNullable<ParseArgsConfig['options']>;

export type ParseResult<Data> =
  | { readonly kind: 'help'; readonly text: string }
  | {
      readonly body: CommandBody<Data>;
      readonly format: OutputFormat;
      readonly input: ParsedInput;
      readonly kind: 'run';
    };

const HELP_FLAGS = new Set(['--help', '-h', '--usage']);

const SHARED_OPTIONS: ParseOptions = {
  'agents-root': { type: 'string' },
  format: { type: 'string' },
  help: { short: 'h', type: 'boolean' },
  usage: { type: 'boolean' },
};

/** The shared switches that consume the following token as their value. */
const SHARED_VALUE_OPTIONS = new Set(['agents-root', 'format']);

const bodiesOf = <Data>(declaration: CommandDeclaration<Data>): CommandBody<Data>[] =>
  declaration.commands === undefined ? [declaration] : Object.values(declaration.commands);

const checkArity = <Data>(body: CommandBody<Data>, count: number): void => {
  const [min, max] = body.arity ?? [0, Number.POSITIVE_INFINITY];
  if (count < min || count > max) {
    throw new UsageError(`Expected positional arguments: ${body.positionals ?? 'none'}.`);
  }
};

/**
 * One body's options are the whole grammar of that body: sibling bodies never widen it, so the
 * same flag name may be a boolean switch in one command and a valued option in another.
 */
const declaredOptions = <Data>(body: CommandBody<Data>): ParseOptions => {
  const merged: ParseOptions = {};
  for (const [name, option] of Object.entries(body.options ?? {})) {
    if (name in SHARED_OPTIONS || option.short === 'h') {
      throw new Error(`Option --${name} is reserved for the shared command-line switches.`);
    }
    merged[name] = {
      ...(option.multiple ? { multiple: true } : {}),
      ...(option.short ? { short: option.short } : {}),
      type: option.type,
    };
  }
  return merged;
};

const formatOf = (value: unknown): OutputFormat => {
  if (value === undefined || value === 'json') {
    return 'json';
  }
  if (value === 'text') {
    return 'text';
  }
  throw new UsageError('--format must be json or text.');
};

const isValueTaking = (option: OptionDeclaration): boolean =>
  option.type === 'string' || option.multiple === true;

const optionIndexOf = <Data>(bodies: readonly CommandBody<Data>[]): OptionIndex => {
  const valueLong = new Set<string>();
  const booleanLong = new Set<string>();
  const valueShort = new Set<string>();
  for (const body of bodies) {
    for (const [name, option] of Object.entries(body.options ?? {})) {
      if (!isValueTaking(option)) {
        booleanLong.add(name);
        continue;
      }
      valueLong.add(name);
      if (option.short !== undefined) {
        valueShort.add(option.short);
      }
    }
  }
  return { booleanLong, valueLong, valueShort };
};

/** The flag name a token spells, without its inline value; empty for a bare `--` or `-`. */
const optionNameOf = (arg: string): string => {
  const long = arg.startsWith('--') ? arg.slice(2) : arg.slice(1);
  return long.split('=')[0] ?? '';
};

const selectBody = <Data>(
  declaration: CommandDeclaration<Data>,
  name: string | undefined,
): { body: CommandBody<Data>; command: string | undefined; consumed: boolean } => {
  if (declaration.commands === undefined) {
    return { body: declaration, command: undefined, consumed: false };
  }
  const names = Object.keys(declaration.commands).join(', ');
  if (name !== undefined && declaration.commands[name] !== undefined) {
    return { body: declaration.commands[name], command: name, consumed: true };
  }
  const fallback = declaration.defaultCommand;
  if (fallback !== undefined && declaration.commands[fallback] !== undefined) {
    return { body: declaration.commands[fallback], command: fallback, consumed: false };
  }
  if (name === undefined) {
    throw new UsageError(`Expected one of: ${names}.`);
  }
  throw new UsageError(`Unknown command "${name}". Expected one of: ${names}.`);
};

/**
 * Whether the token after this one is its value rather than a positional. A name one sibling
 * declares boolean and another declares string stays ambiguous and never swallows, so the
 * command-name scan cannot mis-read an ambiguous flag.
 */
const swallowsNextToken = (arg: string, name: string, index: OptionIndex): boolean => {
  if (arg.includes('=')) {
    return false;
  }
  if (!arg.startsWith('--')) {
    return index.valueShort.has(name);
  }
  return (
    SHARED_VALUE_OPTIONS.has(name) || (index.valueLong.has(name) && !index.booleanLong.has(name))
  );
};

/**
 * The command name is the first positional token, so it is found before the option types are
 * known: a token that is not an option is it, and a value-taking option swallows the token after
 * it. A name one sibling declares boolean and another declares string stays ambiguous, so it never
 * swallows a token; the command name then surfaces the ambiguity as an unknown-command error
 * instead of a silently wrong parse.
 */
const firstPositionalOf = (args: readonly string[], index: OptionIndex): string | undefined => {
  for (let position = 0; position < args.length; position += 1) {
    const arg = args[position] ?? '';
    if (arg === '--') {
      return undefined;
    }
    if (!arg.startsWith('-') || arg === '-') {
      return arg;
    }
    if (swallowsNextToken(arg, optionNameOf(arg), index)) {
      position += 1;
    }
  }
  return undefined;
};

const tokensOf = (
  args: readonly string[],
  options: ParseOptions,
  command: string | undefined,
): { positionals: readonly string[]; values: Readonly<Record<string, OptionValue>> } => {
  try {
    const parsed = parseArgs({ allowPositionals: true, args: [...args], options, strict: true });
    return {
      positionals: parsed.positionals,
      values: parsed.values as Readonly<Record<string, OptionValue>>,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const unknown = /Unknown option '(--[a-z0-9-]+)'/u.exec(message);
    if (unknown !== null) {
      const name = unknown[1] ?? '';
      throw new UsageError(
        command === undefined
          ? `Unknown option ${name}.`
          : `Option ${name} does not apply to "${command}".`,
      );
    }
    throw new UsageError(message);
  }
};

export const parseCommandLine = <Data>(
  declaration: CommandDeclaration<Data>,
  args: readonly string[],
): ParseResult<Data> => {
  const bodies = bodiesOf(declaration);
  if (args.some((arg) => HELP_FLAGS.has(arg))) {
    return { kind: 'help', text: usageText(declaration) };
  }
  const selection = selectBody(declaration, firstPositionalOf(args, optionIndexOf(bodies)));
  const options = { ...SHARED_OPTIONS, ...declaredOptions(selection.body) };
  const { positionals, values } = tokensOf(args, options, selection.command);
  const rest =
    selection.consumed && positionals[0] === (selection.command as string | undefined)
      ? positionals.slice(1)
      : positionals;
  checkArity(selection.body, rest.length);
  const { 'agents-root': agentsRoot, format, help: _help, usage: _usage, ...declared } = values;
  return {
    body: selection.body,
    format: formatOf(format),
    input: {
      agentsRoot: typeof agentsRoot === 'string' ? agentsRoot : undefined,
      command: selection.command,
      positionals: rest,
      values: declared,
    },
    kind: 'run',
  };
};
