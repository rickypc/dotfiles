import { expect, test } from 'bun:test';
import { DOCUMENT_LINE_LIMIT } from '../../../scripts/evals/engine/budgets.js';
import { guardLane, noticeLane } from '../../../scripts/evals/lanes.js';

test('noticeLane reports a hidden character with its position', () => {
  const outcome = noticeLane('one\ntwo\u200Bthree\n');
  expect(outcome.id).toBe('notice');
  expect(outcome.findings.some((finding) => finding.startsWith('hidden-character: line 2'))).toBe(
    true,
  );
});
test('noticeLane reports a prose cue with its line', () => {
  expect(noticeLane('Let us delve into the robust landscape.\n').findings).toEqual([
    'delve-into: line 1.',
  ]);
});
test('noticeLane keeps the text and reports nothing for plain prose', () => {
  expect(noticeLane('Plain text.\n')).toEqual({
    candidate: 'Plain text.\n',
    escalations: [],
    findings: [],
    id: 'notice',
  });
});
test('guardLane passes a short plain document', () => {
  const outcome = guardLane('# Title\n\nShort text.\n');
  expect(outcome).toEqual({
    candidate: '# Title\n\nShort text.\n',
    escalations: [],
    findings: [],
    id: 'guard',
  });
});
test('guardLane refuses a document over the line limit', () => {
  const text = `${Array.from({ length: DOCUMENT_LINE_LIMIT + 1 }, () => 'x').join('\n')}\n`;
  expect(guardLane(text).findings.some((finding) => finding.startsWith('line-limit:'))).toBe(true);
});
test('guardLane reports a changed reflow candidate as an invariant finding', () => {
  const outcome = guardLane('alpha beta gamma\n', { candidate: 'alpha beta\n' });
  expect(outcome.findings.some((finding) => finding.startsWith('reflow-invariant:'))).toBe(true);
});
const MATRIX =
  '| Option | Cost | Verdict |\n| --- | --- | --- |\n| Alpha | 3 | best |\n| Beta | 5 | worse |\n';
test('guardLane escalates a matrix that has no evidence document', () => {
  const outcome = guardLane(MATRIX);
  expect(outcome.findings).toEqual([]);
  expect(outcome.escalations).toEqual([
    'matrix-cell-traceability: Cell traceability needs the evidence document.',
  ]);
});
test('guardLane judges a matrix against a named evidence document', () => {
  const outcome = guardLane(MATRIX, { source: 'x' });
  expect(outcome.escalations).toEqual([]);
  expect(outcome.findings).toContain('Judgment word is present: best');
});
test('guardLane hands the guards its context', () => {
  const outcome = guardLane(MATRIX, {
    lineLimit: 50,
    mustSurvivePhrases: ['A'],
    numbers: ['1'],
    protectedSpans: ['`x`'],
  });
  expect(outcome.candidate).toBe(MATRIX);
});
