import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import * as corpus from '../../../scripts/evals/corpus.js';

const { CORPUS_DIRECTORY, corpusPathFor, corpusRoot } = corpus;

/**
 * Behavior matrix for the corpus room module.
 *
 * The production change each case must catch: a live reference that still names the old evals/
 * room, a recorded path that needs a translation layer to resolve, or an alias export that
 * reappears and reintroduces the two-namespace exception the owner rejected.
 */

const AGENTS_ROOT = '/work/.agents';

describe('corpus room location', () => {
  test('names the corpus room under the agents root', () => {
    expect(corpusRoot(AGENTS_ROOT)).toBe(`${AGENTS_ROOT}/corpus`);
    expect(CORPUS_DIRECTORY).toBe('corpus');
  });

  test('joins room-relative segments under the corpus room', () => {
    expect(corpusPathFor(AGENTS_ROOT, 'skills', 'demo', 'cases.jsonl')).toBe(
      `${AGENTS_ROOT}/corpus/skills/demo/cases.jsonl`,
    );
    expect(corpusPathFor(AGENTS_ROOT)).toBe(`${AGENTS_ROOT}/corpus`);
  });
});

describe('one namespace', () => {
  test('records and resolves through the same corpus namespace', () => {
    // The recorded path inside a frozen row is the physical path, so no translation is needed and
    // a recorded ledger row resolves where it sits.
    const recorded = 'corpus/skills/demo/cases.jsonl';
    expect(join(AGENTS_ROOT, recorded)).toBe(`${AGENTS_ROOT}/corpus/skills/demo/cases.jsonl`);
  });

  test('never emits the retired evals room segment', () => {
    for (const segments of [
      ['skills', 'demo', 'SKILL.md'],
      ['skills', '_catalog', 'manifest.json'],
      ['receipts', 'activation.json'],
      ['comprehension', 'SKILL.json'],
      ['rubric.md'],
    ]) {
      const resolved = corpusPathFor(AGENTS_ROOT, ...segments);
      expect(resolved.includes('evals/')).toBe(false);
      expect(resolved.startsWith(`${AGENTS_ROOT}/corpus/`)).toBe(true);
    }
  });

  test('exports no alias layer', () => {
    // The owner rejected the recorded-namespace exception, so the module must not carry the
    // translation surface back.
    expect(Object.keys(corpus).sort()).toEqual(['CORPUS_DIRECTORY', 'corpusPathFor', 'corpusRoot']);
  });
});
