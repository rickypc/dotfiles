/**
 * The standard switch catalog for every CLI-facing script.
 *
 * A script composes its own switches from this catalog instead of inventing spellings, so `--write`
 * means "apply in place" everywhere, `--all` means "every lane including the expensive ones"
 * everywhere, and the help text is identical everywhere. Composing is explicit: a script lists the
 * names it supports, so a switch a script does not declare is still rejected by the parser rather
 * than silently accepted and ignored.
 */

import type { OptionDeclaration } from './declaration.js';

export const STANDARD_SWITCHES = {
  all: {
    description: 'Select every declared lane, including lanes that cost a model call.',
    type: 'boolean',
  },
  check: {
    description: 'Exit nonzero when the report carries any finding.',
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

export const optionSet = (
  names: readonly StandardSwitchName[],
): Readonly<Record<string, OptionDeclaration>> =>
  Object.fromEntries(names.map((name) => [name, STANDARD_SWITCHES[name]]));
