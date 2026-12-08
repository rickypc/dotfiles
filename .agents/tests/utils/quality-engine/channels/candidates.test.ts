import { describe, expect, test } from 'bun:test';

import {
  CANDIDATE_LABELS,
  candidatePromptFor,
  candidateResponseContract,
  parseCandidateSet,
  renderCandidatePrompt,
} from '../../../../utils/quality-engine/channels/candidates.js';

const THREE = 'A: first\nB: second\nC: third';

describe('candidatePromptFor', () => {
  test('carries the channel, the passage, and the template spec verbatim', () => {
    const prompt = candidatePromptFor('deslop', 'the passage', 'the spec text');
    expect(prompt).toEqual({ channel: 'deslop', passage: 'the passage', spec: 'the spec text' });
  });
});

describe('renderCandidatePrompt', () => {
  test('joins the spec and the passage under a passage heading', () => {
    const text = renderCandidatePrompt(
      candidatePromptFor('deslop', 'the passage', '# Deslop\n\nA: x\n'),
    );
    expect(text).toBe('# Deslop\n\nA: x\n\n## Passage to rewrite\n\nthe passage');
  });

  test('trims the spec and the passage edges', () => {
    const text = renderCandidatePrompt(candidatePromptFor('deslop', '  p  ', '  s  \n'));
    expect(text).toBe('  s\n\n## Passage to rewrite\n\n  p');
  });
});

describe('candidateResponseContract', () => {
  test('names every label, one block per label, and the distinctness rule', () => {
    const contract = candidateResponseContract(['A', 'B', 'C']);
    expect(contract).toContain('exactly 3 labeled candidates');
    expect(contract).toContain('A, B, C');
    expect(contract).toContain('label followed by a colon');
    expect(contract).toContain('different texts');
    expect(contract).toContain('refused and re-asked, not repaired in place');
  });

  test('follows the label list it is handed', () => {
    expect(candidateResponseContract(['X', 'Y'])).toContain(
      'exactly 2 labeled candidates, one block per label: X, Y.',
    );
  });
});

describe('parseCandidateSet', () => {
  test('parses three labeled candidates', () => {
    const parsed = parseCandidateSet(THREE);
    expect(parsed.status).toBe('parsed');
    if (parsed.status !== 'parsed') {
      return;
    }
    expect(parsed.candidates).toEqual([
      { label: 'A', text: 'first' },
      { label: 'B', text: 'second' },
      { label: 'C', text: 'third' },
    ]);
  });

  test('collects continuation lines under the open label', () => {
    const parsed = parseCandidateSet('A: line one\nline two\nB: second\nC: third');
    expect(parsed.status).toBe('parsed');
    if (parsed.status !== 'parsed') {
      return;
    }
    expect(parsed.candidates[0]?.text).toBe('line one\nline two');
  });

  test('ignores leading prose before the first label', () => {
    const parsed = parseCandidateSet(`Here are the candidates.\n\n${THREE}`);
    expect(parsed.status).toBe('parsed');
    if (parsed.status !== 'parsed') {
      return;
    }
    expect(parsed.candidates).toHaveLength(3);
  });

  test('drops a blank line between two labels without splitting either block', () => {
    const parsed = parseCandidateSet('A: first\n\nB: second\nC: third');
    expect(parsed.status).toBe('parsed');
    if (parsed.status !== 'parsed') {
      return;
    }
    expect(parsed.candidates[0]?.text).toBe('first');
  });

  test('keeps a blank line inside one block', () => {
    const parsed = parseCandidateSet('A: first\n\nsecond block\nB: x\nC: y');
    expect(parsed.status).toBe('parsed');
    if (parsed.status !== 'parsed') {
      return;
    }
    expect(parsed.candidates[0]?.text).toBe('first\n\nsecond block');
  });

  test('accepts a custom label list', () => {
    const parsed = parseCandidateSet('X: one\nY: two', ['X', 'Y']);
    expect(parsed.status).toBe('parsed');
    if (parsed.status !== 'parsed') {
      return;
    }
    expect(parsed.candidates.map((candidate) => candidate.label)).toEqual(['X', 'Y']);
  });

  test('refuses two identical candidates and names both labels', () => {
    const parsed = parseCandidateSet('A: same\nB: same\nC: third');
    expect(parsed.status).toBe('unparseable');
    if (parsed.status === 'parsed') {
      return;
    }
    expect(parsed.problem).toContain('A and B are the same text');
    expect(parsed.nextAction).toContain('re-ask the boundary');
  });

  test('treats whitespace-only differences as duplicates', () => {
    const parsed = parseCandidateSet('A: same\nB:   same  \nC: third');
    expect(parsed.status).toBe('unparseable');
    if (parsed.status === 'parsed') {
      return;
    }
    expect(parsed.problem).toContain('A and B');
  });

  test('refuses a repeated label', () => {
    const parsed = parseCandidateSet('A: one\nA: two\nB: x\nC: y');
    expect(parsed.status).toBe('unparseable');
    if (parsed.status === 'parsed') {
      return;
    }
    expect(parsed.problem).toBe('Candidate label A appears more than once.');
  });

  test('refuses an unknown label', () => {
    const parsed = parseCandidateSet('A: one\nZ: two\nC: three');
    expect(parsed.status).toBe('unparseable');
    if (parsed.status === 'parsed') {
      return;
    }
    expect(parsed.problem).toBe('Candidate label Z is not one of A, B, C.');
  });

  test('refuses a missing label and names it', () => {
    const parsed = parseCandidateSet('A: one\nB: two');
    expect(parsed.status).toBe('unparseable');
    if (parsed.status === 'parsed') {
      return;
    }
    expect(parsed.problem).toBe('The labeled set is missing C.');
  });

  test('refuses an empty candidate and names it', () => {
    const parsed = parseCandidateSet('A: one\nB:\nC: three');
    expect(parsed.status).toBe('unparseable');
    if (parsed.status === 'parsed') {
      return;
    }
    expect(parsed.problem).toBe('Candidate B is empty.');
  });

  test('refuses text with no label at all', () => {
    const parsed = parseCandidateSet('just prose with no label');
    expect(parsed.status).toBe('unparseable');
    if (parsed.status === 'parsed') {
      return;
    }
    expect(parsed.problem).toBe('The labeled set is missing A, B, C.');
  });

  test('declares the three labels every channel set uses', () => {
    expect(CANDIDATE_LABELS).toEqual(['A', 'B', 'C']);
  });
});
