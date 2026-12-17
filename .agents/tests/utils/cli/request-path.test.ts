import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';
import { isTemporaryRequestPath } from '../../../utils/cli/request-path.js';

describe('isTemporaryRequestPath', () => {
  const root = tmpdir();

  test('accepts a child of the operating-system temporary directory', () => {
    expect(isTemporaryRequestPath(`${root}/request.json`, root)).toBe(true);
  });

  test('tolerates a trailing separator on the directory and rejects everything else', () => {
    expect(isTemporaryRequestPath(`${root}/request.json`, `${root}/`)).toBe(true);
    expect(isTemporaryRequestPath(root, root)).toBe(false);
    expect(isTemporaryRequestPath(`${root}x/request.json`, root)).toBe(false);
    expect(isTemporaryRequestPath('/Users/example/request.json', root)).toBe(false);
    expect(isTemporaryRequestPath('request.json', root)).toBe(false);
  });
});
