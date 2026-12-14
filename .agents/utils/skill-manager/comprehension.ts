import { relative, sep } from 'node:path';
import { type SourceBlock, sourceUnits } from '../../scripts/evals/engine/atom/index.js';
import { formatJson } from '../json-format.js';

const LETTERS = ['A', 'B', 'C', 'D'] as const;

const SPLIT_NOTES: Readonly<Record<string, string>> = {
  train: 'Use failures from this split to rewrite unclear passages.',
  validation: 'Keep fixed and hidden from rewrite decisions.',
};

const NEGATIONS: readonly (readonly [cue: string, replacement: string])[] = [
  ['must not', 'must'],
  ['may not', 'may'],
  ['never', 'always'],
  ['do not', 'always'],
  ['cannot', 'can'],
  ['must', 'must not'],
  ['always', 'never'],
  ['requires', 'does not require'],
  ['needs', 'does not need'],
  ['is required', 'is optional'],
  ['only', 'not only'],
  ['refuses', 'accepts'],
  ['prohibits', 'allows'],
];

const CUES: readonly string[] = [
  'must',
  'never',
  'always',
  'do not',
  'only',
  'requires',
  'refuse',
  'prohibit',
  'cannot',
  'may not',
  'is required',
  'needs',
];

const MAX_PROBES = 16;
const MIN_WORDS = 6;
const MIN_RULES = 4;
const RUNS_PER_QUERY = 3;

export interface ComprehensionDraft {
  readonly documentPath: string;
  readonly probeCount: number;
  readonly setPath: string;
  readonly skillName: string;
  readonly text: string;
}

export interface ComprehensionProbe {
  readonly evidence: string;
  readonly expected: string;
  readonly id: string;
  readonly query: string;
  readonly split: string;
}

export interface ComprehensionRequest {
  readonly documentPath: string;
  readonly documentText: string;
  readonly setPath: string;
}

const cuePattern = (cue: string): RegExp => new RegExp(cue.replace(/ /gu, '\\s+'), 'iu');

const headingOf = (block: SourceBlock): string => {
  const last = (block.headingPath ?? []).at(-1) ?? 'the document';
  return last.replace(/^#+\s*/u, '');
};

const holdsCue = (text: string): boolean => {
  const lower = ` ${text.toLowerCase()} `;
  return CUES.some((cue) => lower.includes(cue));
};

export const negateRule = (text: string): string => {
  const negation = NEGATIONS.find(([cue]) => cuePattern(cue).test(text));
  if (negation === undefined) {
    return `The document does not state this: ${text}`;
  }
  return text.replace(cuePattern(negation[0]), negation[1]);
};

const optionsFor = (
  rule: SourceBlock,
  position: number,
  rules: readonly SourceBlock[],
): readonly string[] => {
  const correct = position % LETTERS.length;
  const others = rules.filter((candidate) => candidate !== rule);
  const wrong = [...Array(LETTERS.length - 1)].map((_, offset) => {
    const source = others[(position + offset) % others.length] as SourceBlock;
    return negateRule(source.text);
  });
  return [...wrong.slice(0, correct), rule.text, ...wrong.slice(correct)];
};

const probeIdFor = (split: string, position: number): string =>
  `${split}-${String(position + 1).padStart(2, '0')}`;

const queryFor = (rule: SourceBlock, options: readonly string[]): string =>
  [
    `Which statement matches "${headingOf(rule)}" in the document?`,
    ...options.map((option, position) => `${LETTERS[position]}) ${option}`),
  ].join('\n');

const probeFor = (
  rule: SourceBlock,
  index: number,
  rules: readonly SourceBlock[],
): ComprehensionProbe => {
  const split = index % 2 === 0 ? 'train' : 'validation';
  const position = Math.floor(index / 2);
  return {
    evidence: rule.text,
    expected: LETTERS[position % LETTERS.length] as string,
    id: probeIdFor(split, position),
    query: queryFor(rule, optionsFor(rule, position, rules)),
    split,
  };
};

const setKeyOf = (request: ComprehensionRequest): string => {
  const skill = request.documentPath.split('/')[1] ?? '';
  const fileName = (request.setPath.split('/').at(-1) ?? '').replace(/\.json$/u, '');
  return `${skill}--${fileName}`;
};

const targetOf = (request: ComprehensionRequest): string => {
  const setDirectory = request.setPath.split('/').slice(0, -1).join('/');
  return relative(setDirectory, request.documentPath).split(sep).join('/');
};

const wordsOf = (text: string): number => text.split(/\s+/u).filter(Boolean).length;

const isRuleSentence = (block: SourceBlock): boolean => {
  const text = block.text.trim();
  if (!text || text.startsWith('#') || text.startsWith('|') || text.startsWith('```')) {
    return false;
  }
  if ((block.headingPath ?? []).includes('frontmatter')) {
    return false;
  }
  return wordsOf(text) >= MIN_WORDS && holdsCue(text);
};

export const draftComprehensionSet = (request: ComprehensionRequest): ComprehensionDraft => {
  const rules = sourceUnits(request.documentText).filter(isRuleSentence).slice(0, MAX_PROBES);
  if (rules.length < MIN_RULES) {
    throw new Error(
      `Only ${rules.length} rule sentence(s) found in ${request.documentPath}; `
        + `at least ${MIN_RULES} are required, so this comprehension set must be authored by hand.`,
    );
  }
  const queries = rules.map((rule, index) => probeFor(rule, index, rules));
  return {
    documentPath: request.documentPath,
    probeCount: queries.length,
    setPath: request.setPath,
    skillName: setKeyOf(request),
    text: formatJson({
      kind: 'comprehension',
      queries,
      runs_per_query: RUNS_PER_QUERY,
      skill_name: setKeyOf(request),
      splits: SPLIT_NOTES,
      target: targetOf(request),
    }),
  };
};
