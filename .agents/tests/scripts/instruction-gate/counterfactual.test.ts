import { describe, expect, mock, test } from 'bun:test';
import * as realProvider from '../../../utils/quality-engine/provider.js';

// The real module is registered so no divergent double leaks into other same-process files.
mock.module('../../../utils/quality-engine/provider.js', () => realProvider);

const {
  COUNTERFACTUAL_LABELS,
  MAX_EVIDENCE_CHARS,
  MIN_EVIDENCE_CHARS,
  answersOf,
  applyCounterfactual,
  counterfactualBundle,
  makeRandom,
  planCounterfactual,
  scoreCounterfactual,
} = await import('../../../scripts/instruction-gate/counterfactual.js');

const POOL = 'Pool values are `alpha`, `bravo`, `charlie`, `delta`, `echo` and `foxtrot` here.';
const CODE_FACT = 'The mode flag is set to `gamma-mode` for every run of the tool.';
const NUMBER_FACT = 'The reader must keep each probe under 120 tokens at all times.';
const TEXT = [POOL, CODE_FACT, NUMBER_FACT].join('\n');

describe('makeRandom', () => {
  test('is deterministic per seed', () => {
    const values = [1, 2, 3, 4, 5, 6];
    expect(makeRandom(7).shuffle(values)).toEqual(makeRandom(7).shuffle(values));
    expect(makeRandom(7).shuffle(values)).not.toEqual(makeRandom(8).shuffle(values));
  });

  test('keeps every value and does not mutate the input', () => {
    const values = [1, 2, 3, 4];
    const shuffled = makeRandom(3).shuffle(values);
    expect([...shuffled].sort()).toEqual([1, 2, 3, 4]);
    expect(values).toEqual([1, 2, 3, 4]);
  });
});

describe('planCounterfactual', () => {
  test('mutates code and number facts and records the answer by construction', () => {
    const plan = planCounterfactual(TEXT, [CODE_FACT, NUMBER_FACT], 11);
    expect(plan.seed).toBe(11);
    expect(plan.probes.map((probe) => probe.id)).toEqual(['cf-1', 'cf-2']);
    expect(plan.mutatedText).not.toContain('`gamma-mode`');
    expect(plan.mutatedText).not.toContain('120 tokens');
    for (const probe of plan.probes) {
      expect(plan.mutatedText).toContain(probe.mutated);
      expect(COUNTERFACTUAL_LABELS).toContain(probe.expected);
      expect(probe.query).toContain('___');
      const line = probe.query.split('\n').find((row) => row.startsWith(`${probe.expected})`));
      expect(line).toBeDefined();
    }
  });

  test('is reproducible for one seed', () => {
    expect(planCounterfactual(TEXT, [CODE_FACT, NUMBER_FACT], 5)).toEqual(
      planCounterfactual(TEXT, [CODE_FACT, NUMBER_FACT], 5),
    );
  });

  test('deduplicates evidence and counts each skip reason', () => {
    const text = [
      POOL,
      CODE_FACT,
      'Short `x` fact.',
      'A line with no token or number inside it at all, long enough.',
      'The value `alpha` appears again in this sentence for the reader.',
      'The repeated `delta` line appears twice in this document text.',
      'The repeated `delta` line appears twice in this document text.',
    ].join('\n');
    const plan = planCounterfactual(
      text,
      [
        CODE_FACT,
        CODE_FACT,
        'Short `x` fact.',
        'A line with no token or number inside it at all, long enough.',
        'The value `alpha` appears again in this sentence for the reader.',
        'The repeated `delta` line appears twice in this document text.',
        'x'.repeat(MAX_EVIDENCE_CHARS + 1),
      ],
      1,
    );
    expect(plan.probes).toHaveLength(1);
    expect(plan.skipped.length).toBe(2);
    expect(plan.skipped.noToken).toBe(1);
    expect(plan.skipped.notUnique).toBe(1);
    expect(plan.skipped.valueElsewhere).toBe(1);
    expect(MIN_EVIDENCE_CHARS).toBeLessThan(MAX_EVIDENCE_CHARS);
  });

  test('skips an overlapping fact', () => {
    const outer = 'The mode flag is set to `gamma-mode` for every run of the tool.';
    const inner = 'The mode flag is set to `gamma-mode` for every run';
    const plan = planCounterfactual(`${POOL}\n${outer}`, [outer, inner], 2);
    expect(plan.probes).toHaveLength(1);
    expect(plan.skipped.notUnique + plan.skipped.overlap).toBeGreaterThan(0);
  });

  test('skips a code fact when the pool cannot supply distractors', () => {
    const text = `${CODE_FACT}\nOnly one other value \`solo\` exists here for the reader.`;
    const plan = planCounterfactual(text, [CODE_FACT], 4);
    expect(plan.probes).toHaveLength(0);
    expect(plan.skipped.poolShort).toBe(1);
    expect(plan.mutatedText).toBe(text);
  });

  test('handles a comma-separated number', () => {
    const fact = 'The reader accepts at most 1,200 words in one single call.';
    const plan = planCounterfactual(`${fact}\n${POOL}`, [fact], 9);
    expect(plan.probes).toHaveLength(1);
    expect(plan.probes[0]?.mutated).not.toContain('1,200');
  });
});

describe('applyCounterfactual', () => {
  const plan = planCounterfactual(TEXT, [CODE_FACT, NUMBER_FACT], 11);

  test('reproduces the baseline mutation on an unchanged source', () => {
    const applied = applyCounterfactual(plan, TEXT);
    expect(applied.missing).toEqual([]);
    expect(applied.text).toBe(plan.mutatedText);
  });

  test('reports a probe whose evidence is gone or duplicated', () => {
    const gone = applyCounterfactual(plan, TEXT.replace(CODE_FACT, 'Removed.'));
    expect(gone.missing).toEqual(['cf-1']);
    const duplicated = applyCounterfactual(plan, `${TEXT}\n${NUMBER_FACT}`);
    expect(duplicated.missing).toEqual(['cf-2']);
  });

  test('inserts replacement text literally', () => {
    const literal = 'The cost is set to `$&` for every run of the tool right now.';
    const custom = {
      mutatedText: '',
      probes: [{ evidence: literal, expected: 'A', id: 'cf-1', mutated: 'a $1 b', query: '' }],
      seed: 1,
      skipped: { length: 0, noToken: 0, notUnique: 0, overlap: 0, poolShort: 0, valueElsewhere: 0 },
    };
    expect(applyCounterfactual(custom, literal).text).toBe('a $1 b');
  });
});

describe('counterfactualBundle', () => {
  test('lists every probe as one run over the given document', () => {
    const plan = planCounterfactual(TEXT, [CODE_FACT, NUMBER_FACT], 11);
    const bundle = JSON.parse(counterfactualBundle(plan, 'doc')) as {
      document: string;
      instructions: string;
      prompts: { query: string; query_id: string; run: number }[];
    };
    expect(bundle.document).toBe('doc');
    expect(bundle.instructions).toBe(realProvider.DOCUMENT_INSTRUCTIONS);
    expect(bundle.prompts.map((prompt) => prompt.query_id)).toEqual(['cf-1', 'cf-2']);
    expect(bundle.prompts.every((prompt) => prompt.run === 1)).toBe(true);
  });
});

describe('answersOf', () => {
  test('maps query ids to upper-case answers and tolerates blanks', () => {
    const jsonl = ['{"query_id":"cf-1","answer":"b"}', '', '{"query_id":"cf-2"}'].join('\n');
    expect(answersOf(jsonl)).toEqual({ 'cf-1': 'B', 'cf-2': '' });
    expect(answersOf(undefined)).toEqual({});
  });
});

describe('scoreCounterfactual', () => {
  const plan = planCounterfactual(TEXT, [CODE_FACT, NUMBER_FACT], 11);
  const [first, second] = plan.probes as [
    (typeof plan.probes)[number],
    (typeof plan.probes)[number],
  ];
  const right = { 'cf-1': first.expected, 'cf-2': second.expected };

  test('passes when every baseline-correct probe stays correct', () => {
    const score = scoreCounterfactual({ after: right, before: right, missing: [], plan });
    expect(score).toEqual({ baselinePassed: ['cf-1', 'cf-2'], regressed: [] });
  });

  test('flags a wrong answer and a missing probe, but not a baseline miss', () => {
    const wrong = scoreCounterfactual({
      after: { 'cf-1': 'Z', 'cf-2': second.expected },
      before: right,
      missing: [],
      plan,
    });
    expect(wrong.regressed).toEqual(['cf-1']);
    const missing = scoreCounterfactual({ after: right, before: right, missing: ['cf-2'], plan });
    expect(missing.regressed).toEqual(['cf-2']);
    const missed = scoreCounterfactual({
      after: { 'cf-1': 'Z', 'cf-2': 'Z' },
      before: { 'cf-1': 'Z', 'cf-2': second.expected },
      missing: [],
      plan,
    });
    expect(missed.baselinePassed).toEqual(['cf-2']);
    expect(missed.regressed).toEqual(['cf-2']);
  });
});
