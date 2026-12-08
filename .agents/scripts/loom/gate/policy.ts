import path from 'node:path';

import { parseAtomMap } from '../../../utils/quality-engine/atom/index.js';
import type { Baseline, Measurement } from './index.js';

export interface PolicyContext {
  readonly blocked: string | undefined;
  readonly core: readonly string[] | undefined;
}

export interface PolicyDeps {
  readonly agentsRoot: string;
  readonly readText: (file: string) => Promise<string | undefined>;
}

export interface PolicyTarget {
  readonly document: string;
  readonly receiptPath: string;
  readonly setPath: string;
}

export interface PolicyVerdict {
  readonly problems: readonly string[];
  readonly swapped: boolean;
}

export const atomMapPathOf = (setPath: string): string =>
  setPath.replace('/comprehension/', '/atoms/').replace(/\.json$/u, '.md');

// Core probes are the ones the calibration run saw flip. A document with no readable atom map has
// no core, so the plain per-probe rule applies to it.
export const coreOf = async (
  deps: Pick<PolicyDeps, 'agentsRoot' | 'readText'>,
  setPath: string,
): Promise<readonly string[] | undefined> => {
  const text = await deps.readText(path.join(deps.agentsRoot, atomMapPathOf(setPath)));
  if (text === undefined) {
    return undefined;
  }
  try {
    return parseAtomMap(text)
      .sensitivity.filter((entry) => entry.mutantsFlipped > 0)
      .map((entry) => entry.probeId);
  } catch {
    return undefined;
  }
};

// A central document needs a readable atom map: its core probes are the protected ones.
export const policyContext = async (
  deps: PolicyDeps,
  target: PolicyTarget,
  central: boolean,
): Promise<PolicyContext> => {
  if (!central) {
    return { blocked: undefined, core: undefined };
  }
  const core = await coreOf(deps, target.setPath);
  return {
    blocked:
      core === undefined
        ? `BLOCKED ${target.document}: no readable atom map at ${atomMapPathOf(target.setPath)}. Every instruction document needs one; run skill-manager atoms --write first.`
        : undefined,
    core,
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
