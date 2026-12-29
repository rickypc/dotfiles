import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  judgeConceptAdmission,
  renderCapturedConcept,
} from '../../../scripts/knowledge-base/capture.js';
import type { FileSystem } from '../../../utils/filesystem.js';
import { parseOkfConcept } from '../../../utils/knowledge-base/okf.js';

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
describe('capture properties', () => {
  test('parsing a rendered concept recovers its metadata', async () => {
    await fc.assert(
      fc.property(metadata, text, text, (meta, evidence, body) =>
        expect(parseOkfConcept(renderCapturedConcept(meta, evidence, body))).toEqual(meta),
      ),
    );
  });
  test('rendering without evidence is refused', async () => {
    await fc.assert(
      fc.property(metadata, text, (meta, body) =>
        expect(() => renderCapturedConcept(meta, '  ', body)).toThrow(),
      ),
    );
  });
  test('the admission judgment is deterministic', async () => {
    await fc.assert(
      fc.property(metadata, text, text, async (meta, evidence, body) => {
        const first = await judgeConceptAdmission(
          {} as FileSystem,
          '/kb',
          'shared/topic/note.md',
          meta,
          body,
          evidence,
        );
        const second = await judgeConceptAdmission(
          {} as FileSystem,
          '/kb',
          'shared/topic/note.md',
          meta,
          body,
          evidence,
        );
        expect(second).toEqual(first);
      }),
    );
  });
});
