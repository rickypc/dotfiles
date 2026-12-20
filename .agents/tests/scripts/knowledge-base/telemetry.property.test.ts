import { describe, expect, test } from 'bun:test';
import fc from 'fast-check';
import {
  conceptAccessHits,
  orderedSearchHitsForReceipt,
} from '../../../scripts/knowledge-base/telemetry.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const concept = fc.record({ description: word, path: word, title: word, type: word });
describe('telemetry properties', () => {
  test('conceptAccessHits keeps rank order with one hit per concept', () => {
    fc.assert(
      fc.property(fc.array(concept), (concepts) =>
        expect(conceptAccessHits(concepts as never).map((hit) => hit.resourceId)).toEqual(
          concepts.map((entry) => entry.path),
        ),
      ),
    );
  });
  test('concept hits come before discovery hits and blank locations are skipped', () => {
    fc.assert(
      fc.property(fc.array(concept), fc.array(word), (concepts, names) => {
        const hits = orderedSearchHitsForReceipt({
          concepts,
          discovery: { results: [...names.map((name) => ({ name })), { name: '  ' }] },
        } as never);
        expect(hits.map((hit) => hit.resourceId)).toEqual([
          ...concepts.map((entry) => entry.path),
          ...names,
        ]);
      }),
    );
  });
});
