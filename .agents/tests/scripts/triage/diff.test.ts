/**
 * triage/diff.ts behavior matrix.
 *
 * Scope: isolated-unit - the SUT is pure, so no boundary needs a mock. HTML entities are assembled
 * by concatenation in the expected values: the durable-write pipeline decodes a literal entity,
 * so a literal `&` in this source would assert the wrong string.
 */

import { describe, expect, test } from 'bun:test';
import { diffHtml, escapeText, tokenize } from '../../../scripts/triage/diff.js';

const AMPERSAND = `&${'amp;'}`;
const LESS_THAN = `&${'lt;'}`;
const GREATER_THAN = `&${'gt;'}`;

describe('tokenize', () => {
  test('splits letter runs, whitespace runs, and everything else in order', () => {
    expect(tokenize('the cat, sat')).toEqual(['the', ' ', 'cat', ',', ' ', 'sat']);
  });

  test('returns no tokens for empty text', () => {
    expect(tokenize('')).toEqual([]);
  });
});

describe('escapeText', () => {
  test('escapes the three HTML-significant characters and nothing else', () => {
    expect(escapeText('a & b < c > d')).toBe(`a ${AMPERSAND} b ${LESS_THAN} c ${GREATER_THAN} d`);
  });
});

describe('diffHtml', () => {
  test('marks an inserted word on the payload side only', () => {
    const { originalHtml, payloadHtml } = diffHtml('the cat sat', 'the cats sat');
    expect(payloadHtml).toContain('<ins>s</ins>');
    expect(originalHtml).toBe('the cat sat');
    expect(originalHtml).not.toContain('<ins>');
  });

  test('marks a removed word on the original side only', () => {
    const { originalHtml, payloadHtml } = diffHtml('the cats sat', 'the cat sat');
    expect(originalHtml).toContain('<del>s</del>');
    expect(payloadHtml).toBe('the cat sat');
    expect(payloadHtml).not.toContain('<del>');
  });

  test('refines an adjacent changed word down to the changed characters', () => {
    const { originalHtml, payloadHtml } = diffHtml('the cat sat', 'the cot sat');
    expect(originalHtml).toContain('<del>a</del>');
    expect(payloadHtml).toContain('<ins>o</ins>');
    expect(payloadHtml).toContain('c');
  });

  test('marks a replaced punctuation run on the side that changed', () => {
    const { originalHtml, payloadHtml } = diffHtml('a, b', 'a; b');
    expect(originalHtml).toContain('<del>,</del>');
    expect(payloadHtml).toContain('<ins>;</ins>');
    expect(originalHtml).toContain('a');
  });

  test('keeps unchanged text unmarked and escapes payload markup', () => {
    const { originalHtml, payloadHtml } = diffHtml('plain text', 'plain text');
    expect(originalHtml).toBe('plain text');
    expect(payloadHtml).toBe('plain text');
    const markup = diffHtml('', '<b> & </b>');
    expect(markup.payloadHtml).toContain(LESS_THAN);
    expect(markup.payloadHtml).toContain(AMPERSAND);
  });

  test('reports a whole added line as an insertion when there is no original', () => {
    const { originalHtml, payloadHtml } = diffHtml('', 'brand new payload');
    expect(originalHtml).toBe('');
    expect(payloadHtml).toContain('<ins>brand</ins>');
  });

  test('reports a removed line as a deletion on the original side', () => {
    const { originalHtml, payloadHtml } = diffHtml('gone payload', '');
    expect(originalHtml).toContain('<del>gone</del>');
    expect(payloadHtml).toBe('');
  });
});
