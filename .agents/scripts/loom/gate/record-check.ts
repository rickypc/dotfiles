import path from 'node:path';
import type { CommandExecutor } from '../../../utils/process.js';
import { runReaderBatch } from './batch.js';
import {
  answersOf,
  applyCounterfactual,
  type CounterfactualResult,
  counterfactualBundle,
  evidencesOf,
  planCounterfactual,
  resultOf,
  scoreCounterfactual,
} from './counterfactual.js';

export interface RecordCheckDeps {
  readonly agentsRoot: string;
  readonly executor: CommandExecutor;
  readonly now: () => Date;
  readonly readText: (file: string) => Promise<string | undefined>;
  readonly toolsRoot: string;
  readonly writeText: (file: string, content: string) => Promise<void>;
}

export interface RecordCheckInput {
  readonly document: string;
  readonly documentText: string;
  readonly setText: string;
  readonly work: string;
}

export interface RecordCheckResult {
  readonly problems: readonly string[];
  readonly result?: CounterfactualResult;
}

interface SeedCheck {
  readonly regressed: readonly string[];
  readonly result: CounterfactualResult;
}

const SEED_MODULUS = 4294967296;

// One seeded counterfactual run: the git HEAD text is the baseline, every eligible fact is mutated
// in both texts, and a probe the baseline answers correctly must stay correct.
const checkSeed = async (
  input: RecordCheckInput,
  baseline: string,
  seed: number,
  deps: RecordCheckDeps,
): Promise<SeedCheck | undefined> => {
  const plan = planCounterfactual(baseline, evidencesOf(input.setText), seed);
  if (plan.probes.length === 0) {
    return undefined;
  }
  const applied = applyCounterfactual(plan, input.documentText);
  const items = [
    { name: 'cf-before', text: plan.mutatedText },
    { name: 'cf-after', text: applied.text },
  ].map(({ name, text }) => ({
    answersPath: path.join(input.work, `${name}.answers.jsonl`),
    bundlePath: path.join(input.work, `${name}.bundle.json`),
    text,
  }));
  for (const item of items) {
    await deps.writeText(item.bundlePath, counterfactualBundle(plan, item.text));
  }
  const manifest = path.join(input.work, 'cf-batch.json');
  await deps.writeText(
    manifest,
    JSON.stringify({
      items: items.map(({ answersPath, bundlePath }) => ({ answersPath, bundlePath })),
    }),
  );
  await runReaderBatch(deps, manifest, {
    during: ' during the counterfactual check',
    timeoutMs: 20 * 60 * 1000,
  });
  const [before, after] = await Promise.all(items.map((item) => deps.readText(item.answersPath)));
  if (before === undefined || after === undefined) {
    throw new Error('The reader wrote no counterfactual answers.');
  }
  const score = scoreCounterfactual({
    after: answersOf(after),
    before: answersOf(before),
    missing: applied.missing,
    plan,
  });
  return { regressed: score.regressed, result: resultOf(plan, score, applied.missing) };
};

const headText = async (document: string, deps: RecordCheckDeps): Promise<string | undefined> => {
  const shown = await deps.executor({
    args: ['show', `HEAD:./${document}`],
    command: 'git',
    cwd: deps.agentsRoot,
  });
  return shown.code === 0 ? shown.stdout : undefined;
};

// The seed is time-derived, so reader noise can regress one draw. A regression is rechecked once
// with the next seed and rejected only when both seeds regress; there is never a third run.
export const recordCounterfactual = async (
  input: RecordCheckInput,
  deps: RecordCheckDeps,
): Promise<RecordCheckResult> => {
  const baseline = await headText(input.document, deps);
  if (baseline === undefined || baseline === input.documentText) {
    return { problems: [] };
  }
  const seed = deps.now().getTime() % SEED_MODULUS;
  const first = await checkSeed(input, baseline, seed, deps);
  if (first === undefined || first.regressed.length === 0) {
    return { problems: [], ...(first && { result: first.result }) };
  }
  const retrySeed = (seed + 1) % SEED_MODULUS;
  const second = await checkSeed(input, baseline, retrySeed, deps);
  const retried = second?.regressed ?? [];
  return {
    problems:
      retried.length === 0
        ? []
        : [
            `Counterfactual probes regressed against git HEAD on both seeds (seed ${seed}: ${first.regressed.join(', ')}; seed ${retrySeed}: ${retried.join(', ')}).`,
          ],
    result: second?.result ?? first.result,
  };
};
