/**
 * The one never-worse decision every pipeline answers.
 *
 * The question is the same everywhere: does this subject, answered against this probe set by this
 * answerer, stay never-worse against its baseline. A variant changes only the policy it passes: how
 * train probes compare (per probe or as a total), which probes are protected, which written reasons
 * unlock an equal, swapped, or rebaselined result, and whether the prior measurement is carried.
 */

export interface Baseline {
  // Per-probe results; present when the pipeline compares each probe, not totals.
  readonly probes?: readonly ProbeResult[];
  readonly trainPassed: readonly string[];
  readonly validationPassed: number;
}

export interface DecidePolicy {
  // Routing compares score totals: the router reads every description, so one edit moves other
  // skills' probes; a per-probe rule would reject edits for noise the editor cannot control.
  readonly aggregate?: boolean;
  readonly allowEqualReason?: string;
  // Problems that refuse carrying the prior measurement; present only for a guard-only record.
  readonly carry?: readonly string[];
  // Train probes a rule change can flip; present only where the document has calibrated atoms.
  readonly core?: readonly string[];
  // The answerer or its evidence changed since the baseline, so scores are not comparable.
  readonly fingerprintChanged: boolean;
  // Compare each probe and refuse any regression; set only by the training pipeline.
  readonly perProbe?: PerProbePolicy;
  readonly rebaselineReason?: string;
  // A rollback is accepted only when the restored source equals the baseline snapshot.
  readonly restore?: { readonly restored: boolean };
  readonly swapReason?: string;
}

export type Decision =
  | 'allowed-equal'
  | 'baseline'
  | 'guard-only'
  | 'improved'
  | 'perfect'
  | 'rebaseline'
  | 'rollback'
  | 'swap';

export interface Measurement {
  readonly probes?: readonly ProbeResult[];
  readonly trainFailed: readonly string[];
  readonly trainPassed: readonly string[];
  readonly validationPassed: number;
  readonly validationTotal: number;
}

export interface PerProbePolicy {
  // A deterministic check failed, so the candidate is refused before any comparison.
  readonly hardFailure?: string;
  // The frozen probe set changed since the baseline, so results are not comparable.
  readonly matrixChanged: boolean;
  // A candidate must newly pass a probe; false records a result that only may not be worse.
  readonly requireGain: boolean;
  // The candidate source equals the baseline source, which a gain-seeking edit may not do.
  readonly sourceIdentical: boolean;
}

export interface PolicyVerdict {
  readonly problems: readonly string[];
  readonly swapped: boolean;
}

export interface ProbeResult {
  readonly id: string;
  readonly passed: boolean;
  readonly split: 'train' | 'validation';
}

/** The measurement of a candidate nothing could be measured for, such as a rejected preflight. */
export const NO_MEASUREMENT: Measurement = {
  trainFailed: [],
  trainPassed: [],
  validationPassed: 0,
  validationTotal: 0,
};

export interface SplitCounts {
  readonly train: number;
  readonly validation: number;
}

export type Verdict = (
  | { readonly accepted: true; readonly decision: Decision; readonly problems: readonly string[] }
  | { readonly accepted: false; readonly decision?: never; readonly problems: readonly string[] }
) & {
  // Per-probe counts by split; present for a per-probe policy.
  readonly gained?: SplitCounts;
  readonly reason?: string;
  readonly regressed?: SplitCounts;
};

const carryVerdict = (problems: readonly string[]): Verdict =>
  problems.length === 0
    ? { accepted: true, decision: 'guard-only', problems: [] }
    : { accepted: false, problems };

const gainedScore = (
  candidate: Measurement,
  baseline: Baseline,
  aggregate: boolean | undefined,
): boolean =>
  (aggregate
    ? candidate.trainPassed.length > baseline.trainPassed.length
    : candidate.trainPassed.some((id) => !baseline.trainPassed.includes(id)))
  || candidate.validationPassed > baseline.validationPassed;

const improvedVerdict = (
  candidate: Measurement,
  baseline: Baseline,
  policy: DecidePolicy,
): Verdict => {
  if (gainedScore(candidate, baseline, policy.aggregate)) {
    return { accepted: true, decision: 'improved', problems: [] };
  }
  if (candidate.trainFailed.length === 0) {
    return { accepted: true, decision: 'perfect', problems: [] };
  }
  return policy.allowEqualReason
    ? { accepted: true, decision: 'allowed-equal', problems: [] }
    : {
        accepted: false,
        problems: [
          'The edit did not improve a target that still has failing probes; rewrite until a probe newly passes, or rerun with --allow-equal <reason>.',
        ],
      };
};

// The never-worse rule with a protected core. A core probe is one a rule change can flip, so losing
// it is a real regression. Losing any other train probe is a swap: allowed only with a written
// reason and only when the edit gains at least as many probes as it loses. Held-out validation may
// still never lose a pass, because per-probe validation ids stay hidden from the editor.
export const policyProblems = (
  candidate: Measurement,
  baseline: Baseline,
  core: readonly string[],
  swapReason: string | undefined,
): PolicyVerdict => {
  const lost = baseline.trainPassed.filter((id) => candidate.trainFailed.includes(id));
  const problems = lost
    .filter((id) => core.includes(id))
    .map((id) => `Core train probe ${id} passed at baseline and now fails.`);
  const swapped = lost.filter((id) => !core.includes(id));
  const gained =
    candidate.trainPassed.filter((id) => !baseline.trainPassed.includes(id)).length
    + Math.max(0, candidate.validationPassed - baseline.validationPassed);
  if (swapped.length > 0 && !swapReason) {
    problems.push(
      `Non-core train probe ${swapped.join(', ')} passed at baseline and now fails; a swap needs --allow-swap <reason>.`,
    );
  } else if (swapped.length > gained) {
    problems.push(
      `A swap must not lose more than it gains: ${swapped.length} lost against ${gained} gained.`,
    );
  }
  if (candidate.validationTotal > 0 && candidate.validationPassed < baseline.validationPassed) {
    problems.push(
      `Held-out validation fell from ${baseline.validationPassed} to ${candidate.validationPassed} passing probes.`,
    );
  }
  return { problems, swapped: swapped.length > 0 };
};

const rebaselineVerdict = (policy: DecidePolicy): Verdict =>
  policy.rebaselineReason
    ? { accepted: true, decision: 'rebaseline', problems: [] }
    : {
        accepted: false,
        problems: [
          'The reader changed since the baseline, so scores are not comparable; rerun with --rebaseline <reason>.',
        ],
      };

export const sameIds = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && [...left].sort().join('\n') === [...right].sort().join('\n');

/**
 * The aggregate policy of repeated runs: every counted score must reach the required count. A
 * behavior case passes only when each of its checks passed in every run, so one miss rejects.
 */
export const unanimousDecision = (
  scores: readonly number[],
  required: number,
): 'provisional' | 'reject' =>
  scores.every((score) => score === required) ? 'provisional' : 'reject';

// The never-worse rule: nothing that passed at baseline may fail now, held-out validation may not
// lose a pass, and a target that still has failing train probes must gain at least one pass.
const worseProblems = (
  candidate: Measurement,
  baseline: Baseline,
  aggregate: boolean | undefined,
): string[] => {
  const problems = aggregate
    ? candidate.trainPassed.length < baseline.trainPassed.length
      ? [
          `Train score fell from ${baseline.trainPassed.length} to ${candidate.trainPassed.length} passing probes.`,
        ]
      : []
    : baseline.trainPassed
        .filter((id) => candidate.trainFailed.includes(id))
        .map((id) => `Train probe ${id} passed at baseline and now fails.`);
  if (candidate.validationTotal > 0 && candidate.validationPassed < baseline.validationPassed) {
    problems.push(
      `Held-out validation fell from ${baseline.validationPassed} to ${candidate.validationPassed} passing probes.`,
    );
  }
  return problems;
};

const NO_COUNTS: SplitCounts = { train: 0, validation: 0 };

const countBySplit = (probes: readonly ProbeResult[]): SplitCounts => ({
  train: probes.filter(({ split }) => split === 'train').length,
  validation: probes.filter(({ split }) => split === 'validation').length,
});

const describeCounts = ({ train, validation }: SplitCounts): string =>
  `train ${train}, validation ${validation}`;

const probeBlock = (
  problem: string,
  regressed: SplitCounts = NO_COUNTS,
  gained: SplitCounts = NO_COUNTS,
): Verdict => ({ accepted: false, gained, problems: [problem], regressed });

// Guards that refuse a candidate before any probe is compared.
const probeRefusal = (guard: PerProbePolicy): string | undefined => {
  if (guard.hardFailure) {
    return `Deterministic check failed: ${guard.hardFailure}`;
  }
  if (guard.matrixChanged) {
    return 'The frozen query set changed since the baseline; record a new baseline only after a query-set ratchet check passes.';
  }
  return guard.sourceIdentical && guard.requireGain
    ? 'The candidate source is identical to the baseline source.'
    : undefined;
};

// The per-probe never-worse rule: no probe that passed at baseline may fail now, and a candidate
// that must gain has to newly pass at least one probe.
const perProbeVerdict = (
  candidate: Measurement,
  baseline: Baseline,
  guard: PerProbePolicy,
): Verdict => {
  const refusal = probeRefusal(guard);
  if (refusal !== undefined) {
    return probeBlock(refusal);
  }
  const before = baseline.probes ?? [];
  const after = candidate.probes ?? [];
  const beforeById = new Map(before.map((probe) => [probe.id, probe]));
  const afterById = new Map(after.map((probe) => [probe.id, probe]));
  const gains = after.filter((probe) => probe.passed && !beforeById.get(probe.id)?.passed);
  const regressions = before.filter((probe) => probe.passed && !afterById.get(probe.id)?.passed);
  const regressed = countBySplit(regressions);
  const gained = countBySplit(gains);
  if (regressions.length > 0) {
    return probeBlock(
      `Regressed ${regressions.length} previously passing queries (${describeCounts(regressed)}).`,
      regressed,
      gained,
    );
  }
  if (guard.requireGain && gains.length === 0) {
    return probeBlock(
      before.every(({ passed }) => passed)
        ? 'No headroom: the baseline passes every query on every run; append harder queries and record a new baseline.'
        : 'No query newly passes on every run.',
    );
  }
  return {
    accepted: true,
    decision: gains.length > 0 ? 'improved' : 'perfect',
    gained,
    problems: [],
    reason: `Gained ${gains.length} queries (${describeCounts(gained)}) with no regressions.`,
    regressed,
  };
};

const restoreVerdict = (restored: boolean): Verdict =>
  restored
    ? {
        accepted: true,
        decision: 'rollback',
        problems: [],
        reason: 'The restored source matches the baseline snapshot.',
      }
    : {
        accepted: false,
        problems: [
          'The restored source differs from the baseline snapshot; copy the baseline snapshot back.',
        ],
      };

export const decide = (
  candidate: Measurement,
  baseline: Baseline | null,
  policy: DecidePolicy,
): Verdict => {
  if (policy.restore !== undefined) {
    return restoreVerdict(policy.restore.restored);
  }
  if (policy.perProbe !== undefined && baseline !== null) {
    return perProbeVerdict(candidate, baseline, policy.perProbe);
  }
  if (policy.carry !== undefined) {
    return carryVerdict(policy.carry);
  }
  if (baseline === null) {
    return { accepted: true, decision: 'baseline', problems: [] };
  }
  if (policy.fingerprintChanged) {
    return rebaselineVerdict(policy);
  }
  const protectedCore =
    policy.core === undefined
      ? undefined
      : policyProblems(candidate, baseline, policy.core, policy.swapReason);
  const problems = protectedCore?.problems ?? worseProblems(candidate, baseline, policy.aggregate);
  if (problems.length > 0) {
    return { accepted: false, problems };
  }
  return protectedCore?.swapped
    ? { accepted: true, decision: 'swap', problems: [] }
    : improvedVerdict(candidate, baseline, policy);
};
