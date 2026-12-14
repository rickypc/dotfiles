import path from 'node:path';
import { corpusRelativeForRecorded } from '../corpus.js';
import { parseAtomMap } from '../engine/atom/index.js';
import type { PolicyVerdict } from '../engine/decide.js';

export { policyProblems } from '../engine/decide.js';
export type { PolicyVerdict };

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

export const atomMapPathOf = (setPath: string): string =>
  setPath.replace('/comprehension/', '/atoms/').replace(/\.json$/u, '.md');

// Core probes are the ones the calibration run saw flip. A document with no readable atom map has
// no core, so the plain per-probe rule applies to it.
export const coreOf = async (
  deps: Pick<PolicyDeps, 'agentsRoot' | 'readText'>,
  setPath: string,
): Promise<readonly string[] | undefined> => {
  const mapPath = atomMapPathOf(setPath);
  const text = await deps.readText(path.join(deps.agentsRoot, corpusRelativeForRecorded(mapPath)));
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
