import { describe, expect, test } from 'bun:test';

import {
  optionSet,
  STANDARD_SWITCHES,
  type StandardSwitchName,
} from '../../../utils/cli/options.js';

describe('standard switch catalog', () => {
  test('declares every standard switch with its shared description and type', () => {
    expect(STANDARD_SWITCHES['dry-run']).toEqual({
      description: 'Preview the result without writing any file.',
      type: 'boolean',
    });
    expect(STANDARD_SWITCHES.check).toEqual({
      description: 'Exit nonzero when the report carries any finding.',
      type: 'boolean',
    });
    expect(STANDARD_SWITCHES.lane).toEqual({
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

  test('names every standard switch exactly once', () => {
    const names = Object.keys(STANDARD_SWITCHES) as readonly StandardSwitchName[];
    expect(names).toEqual(['all', 'check', 'dry-run', 'lane', 'report', 'write']);
    for (const name of names) {
      expect(STANDARD_SWITCHES[name].type === 'boolean' || name === 'lane').toBe(true);
    }
  });
});
