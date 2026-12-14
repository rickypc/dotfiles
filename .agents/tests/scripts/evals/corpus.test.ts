import { describe, expect, test } from 'bun:test';
import {
  CORPUS_DIRECTORY,
  corpusPathFor,
  corpusPathForRecorded,
  corpusRelativeForRecorded,
  corpusRoot,
  RECORDED_CORPUS_DIRECTORY,
  recordedRelativeFor,
} from '../../../scripts/evals/corpus.js';

/**
 * Behavior matrix for the corpus alias module.
 *
 * The production change each case must catch: a live reference that still names the old room, a
 * recorded row that resolves to a path the rename moved, or a recorded path outside the room that
 * the alias rewrites and therefore loses.
 */

const AGENTS_ROOT = '/work/.agents';

describe('corpus room location', () => {
  test('names the corpus room under the agents root', () => {
    expect(corpusRoot(AGENTS_ROOT)).toBe(`${AGENTS_ROOT}/corpus`);
    expect(CORPUS_DIRECTORY).toBe('corpus');
    expect(RECORDED_CORPUS_DIRECTORY).toBe('evals');
  });

  test('joins room-relative segments under the corpus room', () => {
    expect(corpusPathFor(AGENTS_ROOT, 'skills', 'demo', 'cases.jsonl')).toBe(
      `${AGENTS_ROOT}/corpus/skills/demo/cases.jsonl`,
    );
    expect(corpusPathFor(AGENTS_ROOT)).toBe(`${AGENTS_ROOT}/corpus`);
  });
});

describe('recorded room-relative paths', () => {
  test('rewrites a recorded evals path to the corpus room', () => {
    expect(corpusRelativeForRecorded('evals/skills/demo/cases.jsonl')).toBe(
      'corpus/skills/demo/cases.jsonl',
    );
    expect(corpusRelativeForRecorded('evals')).toBe('corpus');
    expect(corpusRelativeForRecorded('evals/rubric.md')).toBe('corpus/rubric.md');
  });

  test('leaves every path outside the recorded room untouched', () => {
    expect(corpusRelativeForRecorded('skills/demo/SKILL.md')).toBe('skills/demo/SKILL.md');
    expect(corpusRelativeForRecorded('AGENTS.md')).toBe('AGENTS.md');
    expect(corpusRelativeForRecorded('evals-notes.md')).toBe('evals-notes.md');
    expect(corpusRelativeForRecorded('evalsx/skills')).toBe('evalsx/skills');
  });
});

describe('recorded absolute paths', () => {
  test('rewrites an absolute path recorded under the old room', () => {
    expect(
      corpusPathForRecorded(AGENTS_ROOT, `${AGENTS_ROOT}/evals/skills/demo/manifest.json`),
    ).toBe(`${AGENTS_ROOT}/corpus/skills/demo/manifest.json`);
    expect(corpusPathForRecorded(AGENTS_ROOT, `${AGENTS_ROOT}/evals/ledger.jsonl`)).toBe(
      `${AGENTS_ROOT}/corpus/ledger.jsonl`,
    );
  });

  test('rewrites a physical room-relative path back to the recorded namespace', () => {
    expect(recordedRelativeFor('corpus/skills/demo/cases.jsonl')).toBe(
      'evals/skills/demo/cases.jsonl',
    );
    expect(recordedRelativeFor('corpus')).toBe('evals');
    expect(recordedRelativeFor('corpus/rubric.md')).toBe('evals/rubric.md');
  });

  test('leaves a path outside the corpus room untouched when recording it', () => {
    expect(recordedRelativeFor('skills/demo/SKILL.md')).toBe('skills/demo/SKILL.md');
    expect(recordedRelativeFor('corpusx/atoms')).toBe('corpusx/atoms');
    expect(recordedRelativeFor('AGENTS.md')).toBe('AGENTS.md');
  });

  test('leaves a path under another root or outside the room untouched', () => {
    expect(corpusPathForRecorded(AGENTS_ROOT, '/other/.agents/evals/x.json')).toBe(
      '/other/.agents/evals/x.json',
    );
    expect(corpusPathForRecorded(AGENTS_ROOT, `${AGENTS_ROOT}/skills/demo/SKILL.md`)).toBe(
      `${AGENTS_ROOT}/skills/demo/SKILL.md`,
    );
  });
});
