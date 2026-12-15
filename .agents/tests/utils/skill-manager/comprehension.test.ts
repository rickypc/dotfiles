import { describe, expect, test } from 'bun:test';
import { draftComprehensionSet, negateRule } from '../../../utils/skill-manager/comprehension.js';

const DOCUMENT = `---
name: demo
description: A demo skill.
---

# Demo

## 1. Role

Own the demo lane. Every demo must carry a state file.

A demo never runs without a human who will close it.

## 2. Usage

| Verb | Meaning |
| --- | --- |
| run | Run the demo |

\`\`\`ts
const demo = 'must not matter';
\`\`\`

The caller always passes one session id and never a port.

Only the derived port is bound, so a second listener cannot appear.

Balancing the letters is required for every split of the set.
`;

const SET_PATH = 'corpus/skills/demo/comprehension/SKILL.json';
const DOCUMENT_PATH = 'skills/demo/SKILL.md';

const countsOf = (items: readonly Record<string, string>[]): Record<string, number> =>
  items.reduce<Record<string, number>>((counts, item) => {
    counts[item.expected as string] = (counts[item.expected as string] ?? 0) + 1;
    return counts;
  }, {});

const draft = (documentText: string = DOCUMENT) =>
  draftComprehensionSet({ documentPath: DOCUMENT_PATH, documentText, setPath: SET_PATH });

const probes = (documentText: string = DOCUMENT): readonly Record<string, string>[] =>
  JSON.parse(draft(documentText).text).queries;

describe('draftComprehensionSet', () => {
  test('derives probes from rule sentences only', () => {
    const items = probes();
    expect(items.length).toBe(5);
    for (const item of items) {
      expect(DOCUMENT).toContain(item.evidence);
      expect(item.evidence.length).toBeGreaterThan(10);
    }
    expect(items.map((item) => item.evidence)).toEqual([
      'Every demo must carry a state file.',
      'A demo never runs without a human who will close it.',
      'The caller always passes one session id and never a port.',
      'Only the derived port is bound, so a second listener cannot appear.',
      'Balancing the letters is required for every split of the set.',
    ]);
  });

  test('gives every probe four lettered options with its expected letter present', () => {
    for (const item of probes()) {
      const lines = item.query.split('\n');
      expect(lines[0]).toContain('Which statement matches');
      expect(lines.slice(1).length).toBe(4);
      for (const letter of ['A', 'B', 'C', 'D']) {
        expect(lines.some((line) => line.startsWith(`${letter}) `))).toBe(true);
      }
      expect(lines.some((line) => line.startsWith(`${item.expected}) ${item.evidence}`))).toBe(
        true,
      );
    }
  });

  test('numbers probes per split and spreads the answer letters', () => {
    const train = probes().filter((item) => item.split === 'train');
    const validation = probes().filter((item) => item.split === 'validation');
    expect(train.map((item) => item.id)).toEqual(['train-01', 'train-02', 'train-03']);
    expect(validation.map((item) => item.id)).toEqual(['validation-01', 'validation-02']);
    for (const split of [train, validation]) {
      expect(split.length).toBeGreaterThanOrEqual(2);
      const counts = Object.values(countsOf(split));
      expect(Math.max(...counts) * 2).toBeLessThanOrEqual(split.length);
    }
  });

  test('names the subject and the target relative to the set directory', () => {
    const parsed = JSON.parse(draft().text);
    expect(parsed.kind).toBe('comprehension');
    expect(parsed.runs_per_query).toBe(3);
    expect(parsed.skill_name).toBe('demo--SKILL');
    expect(parsed.target).toBe('../../../../skills/demo/SKILL.md');
    expect(parsed.splits.train).toContain('failures');
    expect(parsed.splits.validation).toContain('hidden');
  });

  test('reports the draft envelope and reproduces it byte for byte', () => {
    const first = draft();
    expect(first.probeCount).toBe(5);
    expect(first.setPath).toBe(SET_PATH);
    expect(first.skillName).toBe('demo--SKILL');
    expect(first.documentPath).toBe(DOCUMENT_PATH);
    expect(draft().text).toBe(first.text);
  });

  test('caps the probe list at sixteen rules', () => {
    const many = [...Array(30)]
      .map((_, index) => `Rule ${index} must always be stated in the document body.`)
      .join('\n\n');
    expect(probes(many).length).toBe(16);
  });

  test('refuses a document with too few rule sentences instead of inventing probes', () => {
    const thin = '# Thin\n\nA heading and one plain sentence with no rule at all.';
    expect(() => draft(thin)).toThrow(/Only 0 rule sentence\(s\) found in skills\/demo\/SKILL.md/);
    expect(() => draft(thin)).toThrow(/authored by hand/);
  });
});

describe('negateRule', () => {
  test('flips the first normative cue to make a false option', () => {
    expect(negateRule('Every demo must carry a state file.')).toBe(
      'Every demo must not carry a state file.',
    );
    expect(negateRule('A demo never runs alone.')).toBe('A demo always runs alone.');
    expect(negateRule('Only the derived port is bound.')).toBe(
      'not only the derived port is bound.',
    );
  });

  test('labels a sentence with no cue rather than reusing it as a distractor', () => {
    expect(negateRule('The caller passes one id.')).toBe(
      'The document does not state this: The caller passes one id.',
    );
  });
});
