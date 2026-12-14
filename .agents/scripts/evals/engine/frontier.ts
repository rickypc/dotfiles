export interface Axis<Candidate> {
  readonly compare: (candidate: Candidate, other: Candidate) => Relation;
}

export interface ProbeSelection {
  readonly frontier: readonly string[];
  readonly selected: string | null;
  readonly stopReason: 'no-admissible' | 'selected' | 'trade-off';
}

// Per-atom probe vectors: a candidate is a set of passing train probes plus a held-out count.
export interface ProbeVectorCandidate {
  readonly candidateId: string;
  readonly changedAtoms: number;
  readonly tokenDelta: number;
  readonly trainPassed: readonly string[];
  readonly validationPassed: number;
}

/**
 * The one dominance (Pareto) selection of the quality engine.
 *
 * A candidate dominates another when no axis is worse and at least one is better. A target supplies
 * its axes: the probe-coverage axes of the instruction gate, or the task-family axes of behavior
 * cases. The frontier is every candidate nothing dominates; a pick exists only when every frontier
 * member carries the same result, so a trade-off selects nothing.
 */

export type Relation = 'better' | 'equal' | 'worse';

const compareCount = (left: number, right: number): Relation =>
  left === right ? 'equal' : left > right ? 'better' : 'worse';

// Coverage is containment: a vector that misses a probe the other passes is not comparable, so it
// is worse on this axis and can never dominate.
const compareCoverage = (left: readonly string[], right: readonly string[]): Relation => {
  if (!right.every((id) => left.includes(id))) {
    return 'worse';
  }
  return left.length > right.length ? 'better' : 'equal';
};

export const dominates = <Candidate>(
  candidate: Candidate,
  other: Candidate,
  axes: readonly Axis<Candidate>[],
): boolean => {
  const relations = axes.map(({ compare }) => compare(candidate, other));
  return !relations.includes('worse') && relations.includes('better');
};

export const frontierOf = <Candidate>(
  candidates: readonly Candidate[],
  axes: readonly Axis<Candidate>[],
): Candidate[] =>
  candidates.filter(
    (candidate) =>
      !candidates.some((other) => other !== candidate && dominates(other, candidate, axes)),
  );

export const probeAxes: readonly Axis<ProbeVectorCandidate>[] = [
  { compare: (left, right) => compareCoverage(left.trainPassed, right.trainPassed) },
  { compare: (left, right) => compareCount(left.validationPassed, right.validationPassed) },
];

export const probeFrontierFor = (
  candidates: readonly ProbeVectorCandidate[],
): ProbeVectorCandidate[] => frontierOf(candidates, probeAxes);

const sameVector = (left: ProbeVectorCandidate, right: ProbeVectorCandidate): boolean =>
  left.validationPassed === right.validationPassed
  && left.trainPassed.length === right.trainPassed.length
  && left.trainPassed.every((id) => right.trainPassed.includes(id));

const tieBreak = (left: ProbeVectorCandidate, right: ProbeVectorCandidate): number =>
  left.changedAtoms - right.changedAtoms
  || Math.abs(left.tokenDelta) - Math.abs(right.tokenDelta)
  || left.candidateId.localeCompare(right.candidateId, 'en');

// Admissible candidates only. Equal vectors are ordered by fewest changed atoms, smallest token
// delta, then id; incomparable vectors are a trade-off with no unique choice, so none is selected.
export const selectProbeCandidate = (
  admissible: readonly ProbeVectorCandidate[],
): ProbeSelection => {
  const frontier = probeFrontierFor(admissible);
  const first = frontier[0];
  if (first === undefined) {
    return { frontier: [], selected: null, stopReason: 'no-admissible' };
  }
  const ids = frontier.map(({ candidateId }) => candidateId).sort();
  if (!frontier.every((candidate) => sameVector(candidate, first))) {
    return { frontier: ids, selected: null, stopReason: 'trade-off' };
  }
  const [winner] = [...frontier].sort(tieBreak);
  return { frontier: ids, selected: winner?.candidateId ?? null, stopReason: 'selected' };
};
