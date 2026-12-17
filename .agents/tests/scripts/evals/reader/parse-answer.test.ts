import { expect, test } from 'bun:test';
import { NO_ANSWER, parseAnswer } from '../../../../scripts/evals/reader/answer.js';

const query = 'Q?\nA) alpha\nB) beta\nC) gamma\nD) delta';
const readerReply = (letter: string): string => `Answer: ${letter}`;

test('accepts only one exact answer line naming an available option', () => {
  for (const letter of ['A', 'B', 'C', 'D']) {
    expect(parseAnswer(readerReply(letter), query)).toBe(letter);
  }
  expect(parseAnswer(readerReply('NONE'), query)).toBe(NO_ANSWER);

  const invalid = [
    '',
    'A',
    'A)',
    'Answer: A.',
    'Answer: A because the source says so',
    'The answer is A',
    'answer: A',
    'Answer: E',
    'Answer: A\nAnswer: B',
    'Evidence: Rule one\nAnswer: A',
    '```\nAnswer: A\n```',
  ];
  for (const reply of invalid) {
    expect(parseAnswer(reply, query)).toBe('');
  }
});

test('accepts standard line endings and surrounding whitespace', () => {
  expect(parseAnswer('\r\nAnswer: B\r\n', query)).toBe('B');
});
test('parseAnswer rejects a query that repeats an option label', () => {
  expect(parseAnswer(readerReply('A'), 'Q?\nA) one\nA) two\nB) three')).toBe('');
});
test('parseAnswer rejects a reply that names no option', () => {
  expect(parseAnswer('no answer here', query)).toBe('');
});
