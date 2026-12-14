/**
 * The small helpers every quality-engine module needs and used to redefine.
 *
 * `isRecord` is a plain object, never an array; `hasExactKeys` is the same key set whatever the
 * order; `readOptional` is a file that may be absent.
 */

import type { FileSystem } from '../../../utils/filesystem.js';

export const hasExactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actual = Object.keys(value).sort((left, right) => left.localeCompare(right, 'en'));
  const expected = [...keys].sort((left, right) => left.localeCompare(right, 'en'));
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
};

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const readOptional = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  path: string,
): Promise<string | undefined> => {
  try {
    return await fileSystem.readFile(path, 'utf8');
  } catch {
    return undefined;
  }
};
