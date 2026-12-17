import { expect, test } from 'bun:test';

import { tokenizeBackendRow } from '../../../utils/knowledge-base/tokenizer.js';

test('tokenizes backend table rows and honors quoted segments', () => {
  expect(tokenizeBackendRow('  a /plain/path main')).toEqual(['a', '/plain/path', 'main']);
  expect(tokenizeBackendRow('  spaced "/repo/with space" main')).toEqual([
    'spaced',
    '/repo/with space',
    'main',
  ]);
  expect(tokenizeBackendRow('   ')).toEqual([]);
});
