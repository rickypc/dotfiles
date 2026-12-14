import { expect, test } from 'bun:test';

import { skillLedgerPathFor } from '../../../../scripts/evals/engine/skill-history-paths.js';

const joinPath = (...parts: readonly string[]): string => parts.join('/');

test('keeps the owner ledger tracked inside the skill owner root', () => {
  expect(
    skillLedgerPathFor(
      { legacyRoot: '/plans/quality', ownerRoot: '/agents/corpus/skills/demo', skillName: 'demo' },
      joinPath,
    ),
  ).toBe('/agents/corpus/skills/demo/ledger.jsonl');
});

test('keeps an explicit ledger override ahead of a central owner root', () => {
  expect(
    skillLedgerPathFor(
      {
        legacyRoot: '/plans/quality',
        overrideRoot: '/tmp/custom-quality',
        ownerRoot: '/agents/corpus/skills/demo',
        skillName: 'demo',
      },
      joinPath,
    ),
  ).toBe('/tmp/custom-quality/demo.json');
});

test('falls back to the legacy per-skill ledger file', () => {
  expect(skillLedgerPathFor({ legacyRoot: '/plans/quality', skillName: 'demo' }, joinPath)).toBe(
    '/plans/quality/demo.json',
  );
});
