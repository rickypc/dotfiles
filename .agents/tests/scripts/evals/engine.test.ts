import { describe, expect, test } from 'bun:test';

import {
  escalationsOf,
  findingsOf,
  LANE_DECLARATIONS,
  laneIds,
  measureDocument,
} from '../../../scripts/evals/lane-engine.js';

const SLOP = 'It is important to note that we must delve into the matter.';
const CLEAN = 'The rule is stated.';
const TABLE = ['| a | b |', '| --- | --- |', '| 1 | 2 |'].join('\n');

describe('lane declarations', () => {
  test('declares every lane with a cost, an id, and a summary', () => {
    expect(laneIds(LANE_DECLARATIONS)).toEqual(['condense', 'deslop', 'guard', 'notice']);
    for (const lane of LANE_DECLARATIONS) {
      expect(lane.cost === 'static').toBe(true);
      expect(lane.summary.length).toBeGreaterThan(0);
    }
  });

  test('declares no lane twice', () => {
    expect(new Set(laneIds(LANE_DECLARATIONS)).size).toBe(LANE_DECLARATIONS.length);
  });
});

describe('measureDocument', () => {
  test('returns the source, the candidate, and one run per selected lane', () => {
    const measurement = measureDocument(SLOP, ['guard', 'deslop']);
    expect(measurement.source).toBe(SLOP);
    expect(measurement.lanes.map((lane) => lane.id)).toEqual(['guard', 'deslop']);
    expect(measurement.candidate).toBe(SLOP);
  });

  test('collects the deslop findings a document carries', () => {
    expect(findingsOf(measureDocument(SLOP, ['deslop']))).toEqual([
      'Banned filler is present: it is important to note that',
      'Banned filler is present: delve into',
    ]);
    expect(escalationsOf(measureDocument(SLOP, ['deslop']))).toEqual([]);
  });

  test('reports nothing for a clean document', () => {
    expect(findingsOf(measureDocument(CLEAN, ['guard', 'deslop', 'notice']))).toEqual([]);
    expect(escalationsOf(measureDocument(CLEAN, ['guard', 'deslop', 'notice']))).toEqual([]);
  });

  test('reports a lane the same findings whichever other lanes are selected', () => {
    const long = [
      'This text is significantly longer than the wrapped line budget allows so that the reflow band has real work to do in this particular paragraph, and it also carries more words than a single wrapped line.',
    ].join('\n');
    const alone = findingsOf(measureDocument(long, ['guard']));
    const together = measureDocument(long, ['condense', 'guard']);
    expect(findingsOf(measureDocument(long, ['condense', 'guard']))).toEqual([
      ...findingsOf(measureDocument(long, ['condense'])),
      ...alone,
    ]);
    expect(together.candidate).not.toBe(long);
    expect(together.lanes[0]?.id).toBe('condense');
    expect(findingsOf(together).some((finding) => finding.includes('No word reduction'))).toBe(
      false,
    );
  });

  test('escalates a matrix measured without an evidence document', () => {
    expect(escalationsOf(measureDocument(TABLE, ['guard']))).toEqual([
      'matrix-cell-traceability: Cell traceability needs the evidence document.',
    ]);
  });

  test('reports an unknown lane instead of running it', () => {
    const measurement = measureDocument(CLEAN, ['guard', 'missing']);
    expect(measurement.lanes[1]).toEqual({
      escalations: [],
      findings: ['Unknown lane "missing".'],
      id: 'missing',
    });
    expect(findingsOf(measurement)).toContain('Unknown lane "missing".');
  });

  test('measures nothing for an empty lane selection', () => {
    const measurement = measureDocument(CLEAN, []);
    expect(measurement.lanes).toEqual([]);
    expect(measurement.candidate).toBe(CLEAN);
    expect(measurement.source).toBe(CLEAN);
  });
});
