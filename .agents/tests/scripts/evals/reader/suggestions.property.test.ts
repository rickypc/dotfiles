import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  ROUTER_SELECTION_INSTRUCTIONS,
  routerSelectionMessages,
} from '../../../../scripts/evals/reader/suggestions.js';

describe('routerSelectionMessages properties', () => {
  test('is deterministic and carries the instructions, catalog and query', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), (catalog, query) => {
        const [system, user] = routerSelectionMessages(catalog, query);
        expect(routerSelectionMessages(catalog, query)).toEqual([system, user]);
        expect(system?.content).toBe(`${ROUTER_SELECTION_INSTRUCTIONS}\n\n${catalog}`);
        expect(user?.content).toContain(JSON.stringify({ request: query }));
      }),
    );
  });
});
