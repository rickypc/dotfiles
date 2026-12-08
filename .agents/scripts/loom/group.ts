/** One noun verb that dispatches to named sub-verbs: `skill <sub>`, `reader <sub>`. */

import type { CommandBody, OptionDeclaration, ParsedInput } from '../../utils/cli/declaration.js';
import { UsageError } from '../../utils/cli/usage-error.js';

type Subs = Readonly<Record<string, CommandBody<unknown>>>;

const foreignFlags = (input: ParsedInput, body: CommandBody<unknown>, all: string[]): string[] =>
  all.filter(
    (flag) =>
      body.options?.[flag] === undefined
      && input.values[flag] !== undefined
      && input.values[flag] !== false,
  );

const chosen = (
  name: string,
  subs: Subs,
  input: ParsedInput,
  flags: string[],
): {
  readonly body: CommandBody<unknown>;
  readonly rest: readonly string[];
  readonly sub: string;
} => {
  const [sub = '', ...rest] = input.positionals;
  const body = subs[sub];
  if (body === undefined) {
    throw new UsageError(
      `Unknown ${name} sub-verb "${sub}"; use one of ${Object.keys(subs).sort().join(', ')}.`,
    );
  }
  const [min, max] = body.arity ?? [0, Number.POSITIVE_INFINITY];
  if (rest.length < min || rest.length > max) {
    throw new UsageError(`${name} ${sub} takes ${body.positionals || 'no arguments'}.`);
  }
  const foreign = foreignFlags(input, body, flags);
  if (foreign.length > 0) {
    throw new UsageError(
      `${name} ${sub} does not take ${foreign.map((flag) => `--${flag}`).join(', ')}.`,
    );
  }
  return { body, rest, sub };
};

const unionOptions = (subs: Subs): Readonly<Record<string, OptionDeclaration>> => {
  const merged: Record<string, OptionDeclaration> = {};
  for (const [name, body] of Object.entries(subs)) {
    for (const [flag, declaration] of Object.entries(body.options ?? {})) {
      const known = merged[flag];
      if (known !== undefined && known.type !== declaration.type) {
        throw new Error(
          `Sub-verb ${name} declares --${flag} as ${declaration.type}, not ${known.type}.`,
        );
      }
      merged[flag] = known ?? declaration;
    }
  }
  return merged;
};

export const groupBody = (name: string, summary: string, subs: Subs): CommandBody<unknown> => {
  const options = unionOptions(subs);
  const renderers = new WeakMap<object, NonNullable<CommandBody<unknown>['renderText']>>();
  return {
    arity: [1, Number.POSITIVE_INFINITY],
    options,
    positionals: `<${Object.keys(subs).sort().join('|')}> [args]...`,
    renderText: (data) => {
      const render = typeof data === 'object' && data !== null ? renderers.get(data) : undefined;
      return render === undefined ? JSON.stringify(data, null, 2) : render(data);
    },
    run: async (input, context) => {
      const { body, rest, sub } = chosen(name, subs, input, Object.keys(options));
      const data = await body.run(
        { ...input, command: `${name} ${sub}`, positionals: rest },
        context,
      );
      if (typeof data === 'object' && data !== null && body.renderText !== undefined) {
        renderers.set(data, body.renderText);
      }
      return data;
    },
    summary,
  };
};
