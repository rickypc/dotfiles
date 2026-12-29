import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  parseOkfConcept,
  renderOkfConcept,
  validateOkfMetadata,
} from '../../../utils/knowledge-base/okf.js';

const text = fc
  .stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,20}$/u)
  .map((value) => value.trim())
  .filter((value) => value !== '');
const metadata = fc.record({
  description: text,
  tags: fc.array(text, { maxLength: 4, minLength: 1 }),
  title: text,
  type: text,
});

const thrownBy = (run: () => unknown): unknown => {
  try {
    run();
    return undefined;
  } catch (error) {
    return error;
  }
};

describe('okf properties', () => {
  test('rendering then parsing returns the metadata', async () => {
    await fc.assert(
      fc.property(metadata, text, (data, body) =>
        expect(parseOkfConcept(renderOkfConcept(data, body))).toEqual(data),
      ),
    );
  });

  test.each([
    { damage: (data: Record<string, unknown>) => ({ ...data, type: ' ' }), name: 'a blank type' },
    { damage: (data: Record<string, unknown>) => ({ ...data, tags: [] }), name: 'empty tags' },
    {
      damage: (data: Record<string, unknown>) => ({ ...data, title: undefined }),
      name: 'a missing title',
    },
  ])('validation rejects $name', async ({ damage }) => {
    await fc.assert(
      fc.property(metadata, (data) =>
        expect(() => validateOkfMetadata(damage(data) as never)).toThrow(
          'OKF metadata field is required',
        ),
      ),
    );
  });

  test('parsing never throws anything but an Error', async () => {
    await fc.assert(
      fc.property(fc.string(), (content) => {
        const thrown = thrownBy(() => parseOkfConcept(content));
        expect(thrown === undefined || thrown instanceof Error).toBe(true);
      }),
    );
  });
});
