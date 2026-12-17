import { expect, test } from 'bun:test';
import { parseSkillName, UNPARSEABLE_ROUTE } from '../../../../scripts/evals/reader/index.js';

test('accepts only one complete catalog name or the no-skill sentinel', () => {
  const names = ['aidp', 'aidx', 'knowledge-base', 'skill-manager', 'review-changes'];
  const cases = [
    ['aidp', 'aidp'],
    ['`knowledge-base`.', UNPARSEABLE_ROUTE],
    ['The answer is NO_SKILL', UNPARSEABLE_ROUTE],
    ['skill-manager or aidx', UNPARSEABLE_ROUTE],
    ['aidx, then aidp', UNPARSEABLE_ROUTE],
    ['review_changes', 'review-changes'],
    ['Knowledge Base', 'knowledge-base'],
    ['no skill', 'NO_SKILL'],
    ['SKILL-MANAGER', 'skill-manager'],
    ['The difference is explained by knowledge-base.', UNPARSEABLE_ROUTE],
    ['knowledge-base\nAnswer: knowledge-base', UNPARSEABLE_ROUTE],
    ['banana', UNPARSEABLE_ROUTE],
    ['aidpx', UNPARSEABLE_ROUTE],
    ['', UNPARSEABLE_ROUTE],
  ];
  for (const [reply, expected] of cases) {
    expect(parseSkillName(reply, names)).toBe(expected);
  }
  expect(parseSkillName('knowledge-base\n', ['knowledge-base'])).toBe('knowledge-base');
  expect(parseSkillName('react-native', ['react', 'react-native'])).toBe('react-native');
});
