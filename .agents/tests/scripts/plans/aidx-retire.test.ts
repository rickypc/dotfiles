import { expect, test } from 'bun:test';
import { changeSummary, planTitle, SUMMARY_LIMIT } from '../../../scripts/plans/aidx-retire.js';

test('changeSummary keeps a short title as it is', () => {
  expect(changeSummary('"Fix the retry policy"')).toBe('Fix the retry policy');
});
test('changeSummary cuts at a word boundary within the limit and drops trailing punctuation', () => {
  const line = changeSummary(
    'Rebuild the agents runtime: narrow retrieval, one file-tool entrypoint, slim instructions',
  );
  expect(line.length).toBeLessThanOrEqual(SUMMARY_LIMIT);
  expect(line).toBe('Rebuild the agents runtime: narrow retrieval, one file-tool entrypoint, slim');
});
test('changeSummary cuts a single long word at the limit', () => {
  expect(changeSummary('x'.repeat(120))).toBe('x'.repeat(SUMMARY_LIMIT));
});
test('planTitle reads the frontmatter title and returns an empty string without one', () => {
  expect(planTitle('---\ntitle: "A plan"\n---\n')).toBe('"A plan"');
  expect(planTitle('no frontmatter')).toBe('');
});
