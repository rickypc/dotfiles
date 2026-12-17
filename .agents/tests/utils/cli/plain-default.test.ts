import { expect, test } from 'bun:test';
import { withPlainDefault } from '../../../utils/cli/plain-default.js';

test('turns the plain format on unless the caller names a format', () => {
  expect(withPlainDefault(['/repo', 'q'])).toEqual(['--format', 'text', '/repo', 'q']);
  expect(withPlainDefault(['/repo', '--format', 'json'])).toEqual(['/repo', '--format', 'json']);
  expect(withPlainDefault(['--format=json', '/repo'])).toEqual(['--format=json', '/repo']);
});
