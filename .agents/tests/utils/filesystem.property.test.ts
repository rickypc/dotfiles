import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import { parentDirectory } from '../../utils/filesystem.js';

const segment = fc.stringMatching(/^[a-z]{1,6}$/u);

describe('parentDirectory properties', () => {
  test('the parent of a joined path is the directory it was joined onto', async () => {
    await fc.assert(
      fc.property(fc.array(segment, { maxLength: 4, minLength: 1 }), segment, (dirs, file) => {
        const directory = `/${dirs.join('/')}`;
        expect(parentDirectory(`${directory}/${file}`)).toBe(directory);
      }),
    );
  });

  test('a file directly under the root has the root as parent', async () => {
    await fc.assert(fc.property(segment, (file) => expect(parentDirectory(`/${file}`)).toBe('/')));
  });

  test('a path without a separator throws', async () => {
    await fc.assert(
      fc.property(segment, (file) =>
        expect(() => parentDirectory(file)).toThrow('An absolute file path is required'),
      ),
    );
  });
});
