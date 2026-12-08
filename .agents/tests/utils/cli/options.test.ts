import { describe, expect, test } from 'bun:test';

import type { CommandBody, GroupCommand } from '../../../utils/cli/declaration.js';
import {
  optionSet,
  STANDARD_SWITCHES,
  type StandardSwitchName,
  standardSwitch,
  withStandardCommandOptions,
  withStandardOptions,
} from '../../../utils/cli/options.js';

const body: CommandBody<string> = {
  options: { own: { description: 'a local switch', type: 'boolean' } },
  run: () => 'ok',
  summary: 'Example.',
};

describe('standard switch catalog', () => {
  test('declares every standard switch with its shared description and type', () => {
    expect(standardSwitch('write')).toBe(STANDARD_SWITCHES.write);
    expect(standardSwitch('dry-run')).toEqual({
      description: 'Preview the result without writing any file.',
      type: 'boolean',
    });
    expect(standardSwitch('lane')).toEqual({
      description: 'Select one lane by id; repeat or comma-separate for several.',
      multiple: true,
      type: 'string',
      value: 'id',
    });
  });

  test('builds an option set from the requested names', () => {
    expect(optionSet(['write', 'report'])).toEqual({
      report: STANDARD_SWITCHES.report,
      write: STANDARD_SWITCHES.write,
    });
    expect(optionSet([])).toEqual({});
  });

  test('composes standard switches ahead of the body own switches', () => {
    const merged = withStandardOptions(body, ['all', 'write']);
    expect(Object.keys(merged.options ?? {})).toEqual(['all', 'write', 'own']);
    expect(merged.summary).toBe('Example.');
    expect(merged.run).toBe(body.run);
  });

  test('keeps the body own spelling when it collides with a standard name', () => {
    const collided: CommandBody<string> = {
      options: { write: { description: 'local write', type: 'boolean' } },
      run: () => 'ok',
      summary: 'Example.',
    };
    expect(withStandardOptions(collided, ['write']).options?.write).toEqual({
      description: 'local write',
      type: 'boolean',
    });
  });

  test('leaves the arity, positionals, renderer, and body untouched', () => {
    const rich: CommandBody<string> = {
      arity: [0, 1],
      lanes: [{ cost: 'static', id: 'guard', summary: 'Quality matrix.' }],
      positionals: '<doc>',
      run: () => 'ok',
      summary: 'Rich.',
    };
    expect(withStandardOptions(rich, ['all'])).toEqual({
      ...rich,
      options: { all: STANDARD_SWITCHES.all },
    });
  });

  test('composes standard switches into every subcommand of a group', () => {
    const group: GroupCommand<string> = {
      commands: {
        measure: { run: () => 'm', summary: 'Measure.' },
        verify: { run: () => 'v', summary: 'Verify.' },
      },
      script: 'scripts/group.ts',
      summary: 'Group.',
    };
    const composed = withStandardCommandOptions(group, ['lane']);
    expect(Object.keys(composed.commands.measure.options ?? {})).toEqual(['lane']);
    expect(Object.keys(composed.commands.verify.options ?? {})).toEqual(['lane']);
    expect(composed.summary).toBe('Group.');
    expect(composed.script).toBe('scripts/group.ts');
  });

  test('names every standard switch exactly once', () => {
    const names = Object.keys(STANDARD_SWITCHES) as readonly StandardSwitchName[];
    expect(names).toEqual(['all', 'dry-run', 'lane', 'report', 'write']);
    for (const name of names) {
      expect(STANDARD_SWITCHES[name].type === 'boolean' || name === 'lane').toBe(true);
    }
  });
});
