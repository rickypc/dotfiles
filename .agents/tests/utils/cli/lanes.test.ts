import { describe, expect, test } from 'bun:test';

import {
  availableLanes,
  type LaneDeclaration,
  laneList,
  laneSummary,
  laneTokens,
  selectedLanes,
  staticLanes,
} from '../../../utils/cli/lanes.js';
import { UsageError } from '../../../utils/cli/usage-error.js';

const guard: LaneDeclaration = { cost: 'static', id: 'guard', summary: 'Quality matrix.' };
const deslop: LaneDeclaration = { cost: 'static', id: 'deslop', summary: 'AI smell.' };
const probe: LaneDeclaration = { cost: 'gpu', id: 'probe', summary: 'Model read.' };
const lanes: readonly LaneDeclaration[] = [guard, deslop, probe];

describe('lane declarations', () => {
  test('summarizes one lane with its cost and id', () => {
    expect(laneSummary(guard)).toBe('  --lane guard  [static] Quality matrix.');
    expect(laneSummary(probe)).toBe('  --lane probe  [gpu] Model read.');
  });

  test('lists every declared lane in order', () => {
    expect(laneList(lanes)).toEqual([
      '  --lane guard  [static] Quality matrix.',
      '  --lane deslop  [static] AI smell.',
      '  --lane probe  [gpu] Model read.',
    ]);
    expect(laneList([])).toEqual([]);
  });

  test('names the available lane ids for an error message', () => {
    expect(availableLanes(lanes)).toBe('guard, deslop, probe');
    expect(availableLanes([])).toBe('');
  });
});

describe('lane tokens', () => {
  test('reads a repeated string option', () => {
    expect(laneTokens(['guard', 'probe'])).toEqual(['guard', 'probe']);
  });

  test('reads a comma separated string option', () => {
    expect(laneTokens('guard, probe ,deslop')).toEqual(['guard', 'probe', 'deslop']);
  });

  test('ignores an undefined option and a boolean option', () => {
    expect(laneTokens(undefined)).toEqual([]);
    expect(laneTokens(true)).toEqual([]);
  });

  test('skips empty tokens and keeps the first occurrence of a repeat', () => {
    expect(laneTokens(['guard', '', '  ', 'guard', 'probe'])).toEqual(['guard', 'probe']);
  });
});

describe('static lanes', () => {
  test('keeps only the lanes that need no model call', () => {
    expect(staticLanes(lanes)).toEqual([guard, deslop]);
    expect(staticLanes([probe])).toEqual([]);
  });
});

describe('selected lanes', () => {
  test('returns nothing for a command that declares no lane', () => {
    expect(selectedLanes({}, [])).toEqual([]);
  });

  test('selects the static lanes when neither --all nor --lane is given', () => {
    expect(selectedLanes({}, lanes)).toEqual([guard, deslop]);
  });

  test('falls back to every lane when no static lane exists', () => {
    expect(selectedLanes({}, [probe])).toEqual([probe]);
  });

  test('selects every declared lane for --all', () => {
    expect(selectedLanes({ all: true }, lanes)).toEqual([guard, deslop, probe]);
  });

  test('selects exactly the named lanes for --lane', () => {
    expect(selectedLanes({ lane: 'probe' }, lanes)).toEqual([probe]);
    expect(selectedLanes({ lane: ['probe', 'guard'] }, lanes)).toEqual([probe, guard]);
    expect(selectedLanes({ lane: 'guard,deslop' }, lanes)).toEqual([guard, deslop]);
  });

  test('rejects an unknown lane id with the available list', () => {
    expect(() => selectedLanes({ lane: 'missing' }, lanes)).toThrow(UsageError);
    expect(() => selectedLanes({ lane: 'missing' }, lanes)).toThrow(
      'Unknown lane "missing". Expected one of: guard, deslop, probe.',
    );
  });

  test('drops a duplicate lane id from one repeated list', () => {
    expect(selectedLanes({ lane: ['probe', 'probe'] }, lanes)).toEqual([probe]);
  });

  test('prefers --all over an empty --lane value', () => {
    expect(selectedLanes({ all: true, lane: '' }, lanes)).toEqual([guard, deslop, probe]);
  });
});
