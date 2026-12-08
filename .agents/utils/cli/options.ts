/**
 * The standard switch catalog for every CLI-facing script.
 *
 * A script composes its own switches from this catalog instead of inventing spellings, so `--write`
 * means "apply in place" everywhere, `--all` means "every lane including the expensive ones"
 * everywhere, and the help text is identical everywhere. Composing is explicit: a script lists the
 * names it supports, so a switch a script does not declare is still rejected by the parser rather
 * than silently accepted and ignored.
 */

import type { CommandBody, GroupCommand, OptionDeclaration } from './declaration.js';

export const STANDARD_SWITCHES = {
  all: {
    description: 'Select every declared lane, including lanes that cost a model call.',
    type: 'boolean',
  },
  'dry-run': {
    description: 'Preview the result without writing any file.',
    type: 'boolean',
  },
  lane: {
    description: 'Select one lane by id; repeat or comma-separate for several.',
    multiple: true,
    type: 'string',
    value: 'id',
  },
  report: {
    description: 'Print the findings with their class and reason.',
    type: 'boolean',
  },
  write: {
    description: 'Apply the result in place; without it the command reports only.',
    type: 'boolean',
  },
} as const;

export type StandardSwitchName = keyof typeof STANDARD_SWITCHES;

export const standardSwitch = (name: StandardSwitchName): OptionDeclaration =>
  STANDARD_SWITCHES[name];

export const optionSet = (
  names: readonly StandardSwitchName[],
): Readonly<Record<string, OptionDeclaration>> =>
  Object.fromEntries(names.map((name) => [name, standardSwitch(name)]));

export const withStandardOptions = <Data>(
  body: CommandBody<Data>,
  names: readonly StandardSwitchName[],
): CommandBody<Data> => ({ ...body, options: { ...optionSet(names), ...body.options } });

export const withStandardCommandOptions = <Data>(
  declaration: GroupCommand<Data>,
  names: readonly StandardSwitchName[],
): GroupCommand<Data> => ({
  ...declaration,
  commands: Object.fromEntries(
    Object.entries(declaration.commands).map(([name, body]) => [
      name,
      withStandardOptions(body, names),
    ]),
  ),
});
