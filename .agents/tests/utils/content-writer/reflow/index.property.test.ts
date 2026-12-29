import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  cpLen,
  joinContent,
  tokenize,
  WIDTH,
  wrapAtoms,
} from '../../../../utils/content-writer/reflow/index.js';

const word = fc.stringMatching(/^[a-z]{1,12}$/u);
const sentence = fc.array(word, { maxLength: 60, minLength: 1 }).map((words) => words.join(' '));
const options = { band: true, bandFloor: 80, width: WIDTH };

describe('reflow engine properties', () => {
  test('tokenize keeps one separator between consecutive atoms', async () => {
    await fc.assert(
      fc.property(fc.string(), (text) => {
        const stream = tokenize(text);
        expect(stream.seps.length).toBe(Math.max(0, stream.atoms.length - 1));
      }),
    );
  });

  test('tokenizing plain words returns those words', async () => {
    await fc.assert(
      fc.property(fc.array(word, { minLength: 1 }), (words) =>
        expect(tokenize(words.join(' ')).atoms).toEqual(words),
      ),
    );
  });

  test('wrapAtoms keeps every atom in order and within the width', async () => {
    await fc.assert(
      fc.property(sentence, (text) => {
        const { atoms, seps } = tokenize(text);
        const result = wrapAtoms(atoms, seps, '', '', options);
        expect(result.lines.join(' ').split(' ')).toEqual([...atoms]);
        expect(result.lines.every((entry) => cpLen(entry) <= WIDTH)).toBe(true);
      }),
    );
  });

  test('joining wrapped lines restores the sentence', async () => {
    await fc.assert(
      fc.property(sentence, (text) => {
        const { atoms, seps } = tokenize(text);
        expect(joinContent(wrapAtoms(atoms, seps, '', '', options).lines)).toBe(text);
      }),
    );
  });
});
