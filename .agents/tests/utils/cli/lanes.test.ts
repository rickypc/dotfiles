import { describe, expect, test } from 'bun:test';
import { type LaneDeclaration, laneList, laneSummary } from '../../../utils/cli/lanes.js';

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
});
