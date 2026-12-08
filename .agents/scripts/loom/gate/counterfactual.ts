import { DOCUMENT_INSTRUCTIONS } from '../../../utils/quality-engine/provider.js';

export interface CounterfactualPlan {
  readonly mutatedText: string;
  readonly probes: readonly CounterfactualProbe[];
  readonly seed: number;
  readonly skipped: Readonly<Record<SkipReason, number>>;
}

export interface CounterfactualProbe {
  readonly evidence: string;
  readonly expected: string;
  readonly id: string;
  readonly mutated: string;
  readonly query: string;
}

export interface CounterfactualResult {
  readonly baselinePassed: readonly string[];
  readonly missing: readonly string[];
  readonly probes: number;
  readonly regressed: readonly string[];
  readonly seed: number;
  readonly skipped: Readonly<Record<SkipReason, number>>;
}

export interface CounterfactualScore {
  readonly baselinePassed: readonly string[];
  readonly regressed: readonly string[];
}

interface Fact {
  readonly evidence: string;
  readonly literal: string;
  readonly offset: number;
  readonly start: number;
}

interface Random {
  readonly shuffle: <Value>(values: readonly Value[]) => Value[];
}

export type SkipReason =
  | 'length'
  | 'noToken'
  | 'notUnique'
  | 'overlap'
  | 'poolShort'
  | 'valueElsewhere';

export const MIN_EVIDENCE_CHARS = 25;
export const MAX_EVIDENCE_CHARS = 300;
export const COUNTERFACTUAL_LABELS = 'ABCD';

const FACT_PATTERN =
  /`([^`\n]{2,40})`|\b(\d[\d,]*)\b(?=\s?(?:percent|lines|characters|chars|tokens|ms|runs|queries|attempts|looks|probes|candidates|rounds|words|%))/u;

const BLANK = '___';

const MODULUS = 4294967296;

export const answersOf = (jsonl: string | undefined): Readonly<Record<string, string>> =>
  Object.fromEntries(
    (jsonl ?? '')
      .split('\n')
      .filter((line) => line.trim() !== '')
      .map((line) => JSON.parse(line) as { answer?: string; query_id: string })
      .map((row) => [row.query_id, String(row.answer ?? '').toUpperCase()]),
  );

export const counterfactualBundle = (plan: CounterfactualPlan, document: string): string =>
  JSON.stringify({
    document,
    instructions: DOCUMENT_INSTRUCTIONS,
    prompts: plan.probes.map((probe) => ({ query: probe.query, query_id: probe.id, run: 1 })),
  });

export const evidencesOf = (setText: string): readonly string[] => {
  const parsed = JSON.parse(setText) as { queries?: readonly Record<string, unknown>[] };
  return (parsed.queries ?? [])
    .filter((query) => query.retired === undefined && typeof query.evidence === 'string')
    .map((query) => query.evidence as string);
};

export const makeRandom = (seed: number): Random => {
  let state = seed % MODULUS;
  const next = (): number => {
    state = (state * 1664525 + 1013904223) % MODULUS;
    return state / MODULUS;
  };
  return {
    shuffle: <Value>(values: readonly Value[]): Value[] => {
      const copy = [...values];
      for (let index = copy.length - 1; index > 0; index--) {
        const other = Math.floor(next() * (index + 1));
        [copy[index], copy[other]] = [copy[other] as Value, copy[index] as Value];
      }
      return copy;
    },
  };
};

const mutate = (text: string, facts: readonly Fact[], probes: readonly CounterfactualProbe[]) =>
  facts
    .map((fact, index) => ({ fact, probe: probes[index] as CounterfactualProbe }))
    .sort((left, right) => right.fact.start - left.fact.start)
    .reduce(
      (current, { fact, probe }) =>
        current.slice(0, fact.start)
        + probe.mutated
        + current.slice(fact.start + fact.evidence.length),
      text,
    );

const occurrences = (text: string, part: string): number => text.split(part).length - 1;

// Applies the baseline plan to a candidate source. A probe whose evidence is gone or no longer
// unique cannot be answered, so it is reported as missing instead of guessed.
export const applyCounterfactual = (
  plan: CounterfactualPlan,
  text: string,
): { readonly missing: readonly string[]; readonly text: string } => {
  const missing: string[] = [];
  let current = text;
  for (const probe of plan.probes) {
    if (occurrences(current, probe.evidence) === 1) {
      current = current.replace(probe.evidence, () => probe.mutated);
    } else {
      missing.push(probe.id);
    }
  }
  return { missing, text: current };
};

const factOf = (text: string, raw: string): Fact | SkipReason => {
  const evidence = raw.trim();
  if (evidence.length < MIN_EVIDENCE_CHARS || evidence.length > MAX_EVIDENCE_CHARS) {
    return 'length';
  }
  if (occurrences(text, evidence) !== 1) {
    return 'notUnique';
  }
  const match = FACT_PATTERN.exec(evidence);
  if (match === null) {
    return 'noToken';
  }
  const literal = match[1] === undefined ? (match[2] as string) : `\`${match[1]}\``;
  if (occurrences(text, literal) !== occurrences(evidence, literal)) {
    return 'valueElsewhere';
  }
  return { evidence, literal, offset: match.index, start: text.indexOf(evidence) };
};

const overlaps = (fact: Fact, kept: readonly Fact[]): boolean =>
  kept.some(
    (other) =>
      fact.start < other.start + other.evidence.length
      && other.start < fact.start + fact.evidence.length,
  );

const eligibleFacts = (
  text: string,
  evidences: readonly string[],
  skipped: Record<SkipReason, number>,
): readonly Fact[] => {
  const kept: Fact[] = [];
  for (const evidence of [...new Set(evidences.map((raw) => raw.trim()))]) {
    const fact = factOf(text, evidence);
    if (typeof fact === 'string') {
      skipped[fact] += 1;
    } else if (overlaps(fact, kept)) {
      skipped.overlap += 1;
    } else {
      kept.push(fact);
    }
  }
  return kept;
};

const poolOf = (text: string): readonly string[] => [
  ...new Set([...text.matchAll(/`([^`\n]{2,40})`/gu)].map((match) => match[1] as string)),
];

export const resultOf = (
  plan: CounterfactualPlan,
  score: CounterfactualScore,
  missing: readonly string[],
): CounterfactualResult => ({
  baselinePassed: score.baselinePassed,
  missing,
  probes: plan.probes.length,
  regressed: score.regressed,
  seed: plan.seed,
  skipped: plan.skipped,
});

// A probe the baseline answered correctly must still be answered correctly by the candidate.
export const scoreCounterfactual = (input: {
  readonly after: Readonly<Record<string, string>>;
  readonly before: Readonly<Record<string, string>>;
  readonly missing: readonly string[];
  readonly plan: CounterfactualPlan;
}): CounterfactualScore => {
  const baselinePassed = input.plan.probes
    .filter((probe) => input.before[probe.id] === probe.expected)
    .map((probe) => probe.id);
  const expected = new Map(input.plan.probes.map((probe) => [probe.id, probe.expected]));
  return {
    baselinePassed,
    regressed: baselinePassed.filter(
      (id) => input.missing.includes(id) || input.after[id] !== expected.get(id),
    ),
  };
};

const spliceLiteral = (fact: Fact, value: string): string =>
  fact.evidence.slice(0, fact.offset)
  + value
  + fact.evidence.slice(fact.offset + fact.literal.length);

const unwrap = (literal: string): string =>
  literal.startsWith('`') ? literal.slice(1, -1) : literal;

const candidatesFor = (
  fact: Fact,
  pool: readonly string[],
  taken: ReadonlySet<string>,
): readonly string[] =>
  pool.filter(
    (value) =>
      value !== unwrap(fact.literal) && !taken.has(value) && !fact.evidence.includes(value),
  );

const probeOf = (
  fact: Fact,
  index: number,
  values: { readonly distractors: readonly string[]; readonly value: string },
  random: Random,
): CounterfactualProbe => {
  const isCode = fact.literal.startsWith('`');
  const shown = isCode ? `\`${values.value}\`` : values.value;
  const options = random.shuffle([values.value, unwrap(fact.literal), ...values.distractors]);
  const stem = spliceLiteral(fact, BLANK);
  return {
    evidence: fact.evidence,
    expected: COUNTERFACTUAL_LABELS[options.indexOf(values.value)] as string,
    id: `cf-${index + 1}`,
    mutated: spliceLiteral(fact, shown),
    query:
      `According to the document: "${stem}"\nWhich option fills ${BLANK} exactly as the document states?\n`
      + options.map((option, at) => `${COUNTERFACTUAL_LABELS[at]}) ${option}`).join('\n'),
  };
};

const valuesFor = (
  fact: Fact,
  pool: readonly string[],
  taken: ReadonlySet<string>,
  random: Random,
): { readonly distractors: readonly string[]; readonly value: string } | undefined => {
  if (!fact.literal.startsWith('`')) {
    const value = String(Math.round(Number(fact.literal.replace(/,/gu, '')) * 2.3 + 3));
    return { distractors: [String(Number(value) + 7), String(Number(value) * 3)], value };
  }
  const [value, ...rest] = random.shuffle(candidatesFor(fact, pool, taken));
  const distractors = random.shuffle(rest).slice(0, 2);
  return value === undefined || distractors.length < 2 ? undefined : { distractors, value };
};

// One seeded plan mutates every eligible fact of a document at once, so a single bundle asks every
// counterfactual question. A fact is eligible only when its value occurs nowhere else in the
// document, because the reader would otherwise answer from the untouched occurrence.
export const planCounterfactual = (
  text: string,
  evidences: readonly string[],
  seed: number,
): CounterfactualPlan => {
  const skipped: Record<SkipReason, number> = {
    length: 0,
    noToken: 0,
    notUnique: 0,
    overlap: 0,
    poolShort: 0,
    valueElsewhere: 0,
  };
  const random = makeRandom(seed);
  const pool = poolOf(text);
  const eligible = eligibleFacts(text, evidences, skipped);
  const taken = new Set(eligible.map((fact) => unwrap(fact.literal)));
  const facts: Fact[] = [];
  const probes: CounterfactualProbe[] = [];
  for (const fact of eligible) {
    const values = valuesFor(fact, pool, taken, random);
    if (values === undefined) {
      skipped.poolShort += 1;
    } else {
      probes.push(probeOf(fact, probes.length, values, random));
      facts.push(fact);
    }
  }
  return { mutatedText: mutate(text, facts, probes), probes, seed, skipped };
};
