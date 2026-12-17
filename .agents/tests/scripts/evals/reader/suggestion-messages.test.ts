import { expect, test } from 'bun:test';
import { routerSelectionMessages } from '../../../../scripts/evals/reader/suggestions.js';

test('router selection classifies a general question instead of answering it', () => {
  const query = 'In one paragraph, what is the difference between a';
  const [system, user] = routerSelectionMessages(
    'Skill catalog: review-changes, knowledge-base, and skill-manager.',
    query,
  );

  expect(system?.content).toContain(
    'An incomplete or malformed request, or one with no clear description match, returns NO_SKILL',
  );
  expect(user?.content).toContain(JSON.stringify({ request: query }));
  expect(user?.content).toContain('Return exactly one exact catalog skill name or NO_SKILL');
  expect(user?.content).toContain('do not answer or complete it');
});
