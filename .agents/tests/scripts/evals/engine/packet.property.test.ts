import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { createActionPacket } from '../../../../scripts/evals/engine/packet.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const groups = fc.uniqueArray(
  fc.record({
    allowedPaths: fc.array(word),
    id: word,
    requiredAssertionIds: fc.array(word, { minLength: 1 }),
    title: word,
  }),
  { comparator: (left, right) => left.id === right.id, minLength: 1 },
);
const input = fc.record({
  forbiddenActions: fc.array(word),
  intentId: word,
  knownUserQuestions: fc.array(word),
  nextPhase: word,
  packetId: word,
  requiredActionGroups: groups,
  state: fc.constant('draft' as never),
});
describe('createActionPacket properties', () => {
  test('preserves the groups and order and is deterministic', async () => {
    await fc.assert(
      fc.property(input, (value) => {
        const packet = createActionPacket(value);
        expect(packet.requiredActionGroups).toEqual(value.requiredActionGroups);
        expect(createActionPacket(value)).toEqual(packet);
      }),
    );
  });
  test('refuses a packet without action groups', async () => {
    await fc.assert(
      fc.property(input, (value) =>
        expect(() => createActionPacket({ ...value, requiredActionGroups: [] })).toThrow(),
      ),
    );
  });
});
