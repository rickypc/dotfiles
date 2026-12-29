import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  buildMessages,
  cacheRootOf,
  isCertificateError,
  kvCapacityFor,
  mapNetworkError,
  NO_SKILL_ANSWER,
  parseSkillName,
  ReaderError,
  UNPARSEABLE_ROUTE,
} from '../../../../scripts/evals/reader/index.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
const anyError = fc.oneof(
  fc.string().map((message) => new Error(message)),
  fc.string(),
  fc.integer(),
  fc.boolean(),
  fc.constant(null),
  fc.constant(undefined),
);
const bundleOf = (document: string, query: string) =>
  ({ document, instructions: 'i', names: undefined, prompts: [{ query }] }) as never;
describe('reader index properties', () => {
  test('parseSkillName never throws and answers a name, NO_SKILL or UNPARSEABLE', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.array(word), (reply, names) => {
        const route = parseSkillName(reply, names);
        expect([NO_SKILL_ANSWER, UNPARSEABLE_ROUTE, ...names]).toContain(route);
      }),
    );
  });
  test('parseSkillName finds a listed name in any letter case', async () => {
    await fc.assert(
      fc.property(word, fc.boolean(), (name, upper) =>
        expect(parseSkillName(upper ? name.toUpperCase() : name, [name])).toBe(name),
      ),
    );
  });
  test('kvCapacityFor is non-decreasing in document size', async () => {
    await fc.assert(
      fc.property(fc.nat({ max: 100_000 }), fc.nat({ max: 100_000 }), (small, extra) =>
        expect(kvCapacityFor(bundleOf('x'.repeat(small + extra), 'q'))).toBeGreaterThanOrEqual(
          kvCapacityFor(bundleOf('x'.repeat(small), 'q')),
        ),
      ),
    );
  });
  test('mapNetworkError is total over any error value', async () => {
    await fc.assert(
      fc.property(anyError, (error) =>
        expect(mapNetworkError(error, 'https://host.test/x')).toBeInstanceOf(ReaderError),
      ),
    );
  });
  test('isCertificateError never throws on any value', async () => {
    await fc.assert(
      fc.property(anyError, (error) => expect(typeof isCertificateError(error)).toBe('boolean')),
    );
  });
  test('buildMessages keeps the query verbatim as the user message', async () => {
    await fc.assert(
      fc.property(fc.string(), fc.string(), fc.string(), (instructions, document, query) => {
        const [system, user] = buildMessages(instructions, document, query);
        expect(user?.content).toBe(query);
        expect(system?.content).toContain(document);
      }),
    );
  });
  test('cacheRootOf is deterministic and ends with hub', async () => {
    await fc.assert(
      fc.property(word, word, (home, hf) => {
        expect(cacheRootOf({ HF_HOME: hf }, home)).toBe(cacheRootOf({ HF_HOME: hf }, home));
        expect(cacheRootOf({}, home).endsWith('/hub')).toBe(true);
      }),
    );
  });
});
