import { expect, test } from 'bun:test';
import * as sut from '../../../../scripts/evals/engine/frontier.js';

type Vector = Parameters<typeof sut.probeFrontierFor>[0][number];

const vec = (
  candidateId: string,
  trainPassed: string[],
  validationPassed = 5,
  changedAtoms = 1,
  tokenDelta = 0,
) => ({ candidateId, changedAtoms, tokenDelta, trainPassed, validationPassed });

test('probe frontier drops a dominated vector and keeps incomparable ones', () => {
  const frontier = sut.probeFrontierFor([
    vec('a', ['p1', 'p2']),
    vec('b', ['p1']),
    vec('c', ['p3']),
  ]);
  expect(frontier.map(({ candidateId }) => candidateId)).toEqual(['a', 'c']);
});

test('probe selection picks the unique dominating vector', () => {
  expect(sut.selectProbeCandidate([vec('a', ['p1', 'p2']), vec('b', ['p1'])])).toEqual({
    frontier: ['a'],
    selected: 'a',
    stopReason: 'selected',
  });
});

test('probe selection breaks equal vectors by changed atoms, token delta, then id', () => {
  const pick = (candidates: ReturnType<typeof vec>[]) =>
    sut.selectProbeCandidate(candidates).selected;
  expect(pick([vec('a', ['p1'], 5, 3), vec('b', ['p1'], 5, 1)])).toBe('b');
  expect(pick([vec('a', ['p1'], 5, 1, -9), vec('b', ['p1'], 5, 1, 4)])).toBe('b');
  expect(pick([vec('b', ['p1']), vec('a', ['p1'])])).toBe('a');
});

test('probe selection returns none for a trade-off and for no admissible candidate', () => {
  expect(sut.selectProbeCandidate([vec('a', ['p1']), vec('b', ['p2'])])).toEqual({
    frontier: ['a', 'b'],
    selected: null,
    stopReason: 'trade-off',
  });
  expect(sut.selectProbeCandidate([vec('a', ['p1'], 6), vec('b', ['p1'], 5)]).selected).toBe('a');
  expect(sut.selectProbeCandidate([])).toEqual({
    frontier: [],
    selected: null,
    stopReason: 'no-admissible',
  });
});

test('dominates needs no worse axis and at least one better axis', () => {
  const axes: readonly sut.Axis<number>[] = [
    { compare: (left, right) => (left === right ? 'equal' : left > right ? 'better' : 'worse') },
  ];
  expect(sut.dominates(2, 1, axes)).toBe(true);
  expect(sut.dominates(1, 2, axes)).toBe(false);
  expect(sut.dominates(1, 1, axes)).toBe(false);
  expect(sut.dominates(1, 1, [])).toBe(false);
});

test('frontierOf keeps every candidate nothing dominates', () => {
  const axes: readonly sut.Axis<[number, number]>[] = [
    {
      compare: (left, right) =>
        left[0] === right[0] ? 'equal' : left[0] > right[0] ? 'better' : 'worse',
    },
    {
      compare: (left, right) =>
        left[1] === right[1] ? 'equal' : left[1] > right[1] ? 'better' : 'worse',
    },
  ];
  const kept = sut.frontierOf(
    [
      [1, 1],
      [2, 0],
      [0, 2],
      [0, 0],
    ],
    axes,
  );
  expect(kept).toEqual([
    [1, 1],
    [2, 0],
    [0, 2],
  ]);
});

test('probe coverage ranks a vector that misses a probe as incomparable, not dominated', () => {
  const frontier = sut.probeFrontierFor([vec('a', ['p1'], 6), vec('b', ['p2'], 5)]);
  expect(frontier.map(({ candidateId }) => candidateId)).toEqual(['a', 'b']);
});

test('probeAxes compare coverage first and validation second', () => {
  const [coverage, validation] = sut.probeAxes as readonly sut.Axis<Vector>[];
  expect(coverage?.compare(vec('a', ['p1', 'p2']), vec('b', ['p1']))).toBe('better');
  expect(coverage?.compare(vec('a', ['p1']), vec('b', ['p1']))).toBe('equal');
  expect(coverage?.compare(vec('a', ['p1']), vec('b', ['p2']))).toBe('worse');
  expect(validation?.compare(vec('a', [], 4), vec('b', [], 5))).toBe('worse');
});
