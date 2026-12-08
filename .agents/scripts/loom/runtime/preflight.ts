import { SKILL_LINE_LIMIT } from '../../../utils/quality-engine/budgets.js';
import { BAND_OPTIONS } from '../../../utils/reflow/band.js';
import { reflowText, residualOverLimitLines } from '../../../utils/reflow/file.js';
import { sanitizeFindings } from '../../../utils/sanitize/index.js';
import { evidencesOf } from '../gate/counterfactual.js';
import { budgetProblems, parseRatchet, type TokenCounterResult } from '../gate/tokens.js';

// Deterministic checks of one candidate document, run before any model loads. A candidate that
// fails any of them is rejected with the check that rejected it and the reason, so the GPU only
// ever judges a clean candidate.

type Check = (text: string, spec: PreflightSpec, deps: PreflightDeps) => Promise<readonly string[]>;

export interface PreflightDeps {
  readonly countTokens: () => Promise<TokenCounterResult>;
  readonly readText: (file: string) => Promise<string | undefined>;
}

export interface PreflightSpec {
  readonly document: string;
  readonly ratchetPath?: string;
  readonly setPath?: string;
}

export interface Rejection {
  readonly check: string;
  readonly reason: string;
}

// Documents wrap at 100 columns and evidence is stored as one line, so compare on collapsed whitespace.
const collapse = (value: string): string => value.replace(/\s+/gu, ' ');

const lineLimit: Check = async (text, spec) => {
  const lines = text.replace(/\n$/u, '').split('\n').length;
  return spec.document.split('/').at(-1) === 'SKILL.md' && lines > SKILL_LINE_LIMIT
    ? [`${spec.document} has ${lines} lines; the limit is ${SKILL_LINE_LIMIT}.`]
    : [];
};

const occurrences = (text: string, part: string): number =>
  collapse(text).split(collapse(part)).length - 1;

const probeEvidence: Check = async (text, spec, deps) => {
  if (spec.setPath === undefined) {
    return [];
  }
  const setText = await deps.readText(spec.setPath);
  if (setText === undefined) {
    return [`The comprehension set ${spec.setPath} is missing.`];
  }
  let evidences: readonly string[];
  try {
    evidences = evidencesOf(setText);
  } catch {
    return [`The comprehension set ${spec.setPath} is not valid JSON.`];
  }
  return evidences
    .map((evidence) => evidence.trim())
    .filter((evidence) => occurrences(text, evidence) !== 1)
    .map((evidence) => `Probe evidence is not found exactly once: "${evidence.slice(0, 80)}"`);
};

// Band mode is the corpus standard: every receipted document is band-canonical, so a block whose
// lines fall short of the band is a rejection exactly like a block that runs past the limit. Both
// checks read the in-memory text only; this gate never writes a file.
const reflowWidth: Check = async (text) => {
  const reflowed = reflowText(text, BAND_OPTIONS);
  const stuck = residualOverLimitLines(reflowed.output, BAND_OPTIONS);
  return [
    ...(reflowed.changed ? ['Blocks run past 100 columns; reflow the document first.'] : []),
    ...(stuck.length > 0 ? [`Lines ${stuck.join(', ')} stay over 100 columns after reflow.`] : []),
  ];
};

const sanitize: Check = async (text) => {
  const findings = sanitizeFindings(text);
  return findings.length === 0
    ? []
    : [
        `Hidden characters the sanitizer would strip: ${findings
          .map(({ codePoint, column, line }) => `line ${line} column ${column} ${codePoint}`)
          .join(', ')}.`,
      ];
};

const tokenBudget: Check = async (text, spec, deps) => {
  const counter = await deps.countTokens();
  if (typeof counter === 'string') {
    return [counter];
  }
  const ratchet = parseRatchet(
    spec.ratchetPath === undefined ? undefined : await deps.readText(spec.ratchetPath),
  );
  return typeof ratchet === 'string'
    ? [ratchet]
    : budgetProblems(spec.document, counter(text), ratchet.documents);
};

const CHECKS: readonly (readonly [string, Check])[] = [
  ['line-limit', lineLimit],
  ['reflow-width', reflowWidth],
  ['sanitize', sanitize],
  ['probe-evidence', probeEvidence],
  ['token-budget', tokenBudget],
];

export const preflight = async (
  spec: PreflightSpec,
  text: string,
  deps: PreflightDeps,
): Promise<readonly Rejection[]> => {
  const rejections: Rejection[] = [];
  for (const [check, run] of CHECKS) {
    for (const reason of await run(text, spec, deps)) {
      rejections.push({ check, reason });
    }
  }
  return rejections;
};
