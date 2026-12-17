import { describe, expect, mock, test } from 'bun:test';
import {
  assertUnderRoot,
  changeFile,
  createFileHasher,
  createManifestAppender,
  type FileVerbDependencies,
  moveToTrash,
  nowIso,
  patchApplier,
  renderChange,
  renderMove,
  sha256Text,
} from '../../../scripts/knowledge-base/files.js';

const REQUEST = JSON.stringify({
  edits: [{ new: 'b', old: 'a' }],
  file: '/root/dir/file.txt',
});
const dependenciesFor = (present: boolean, request = REQUEST) => {
  const apply = mock(async () => ({
    created: !present,
    edits: [{}, {}],
    verification: { linesAfter: 5, linesBefore: 4, readBack: 'match' },
  }));
  const appendManifest = mock(async (_row: string) => {});
  const movedFrom: string[] = [];
  const dependencies: FileVerbDependencies = {
    appendManifest,
    apply,
    exists: async () => present,
    hashFile: async () => 'abc123',
    moveToTrash: async (path) => {
      movedFrom.push(path);
      return '/home/.Trash/file.txt';
    },
    now: () => '2026-12-15T00:00:00.000Z',
    readRequest: async () => request,
    temporaryDirectory: '/tmp',
  };
  return { appendManifest, apply, dependencies, movedFrom };
};
describe('assertUnderRoot', () => {
  test('accepts a path inside the root, with or without a trailing slash on the root', () => {
    expect(() => assertUnderRoot('/root', '/root/a/b.txt')).not.toThrow();
    expect(() => assertUnderRoot('/root/', '/root/a')).not.toThrow();
  });
  test.each([
    ['a sibling with the same prefix', '/rooted/a'],
    ['the root itself', '/root'],
    ['a parent escape', '/root/../etc/passwd'],
    ['an unrelated path', '/etc/passwd'],
  ])('rejects %s', (_label, path) => {
    expect(() => assertUnderRoot('/root', path)).toThrow('inside the approved root');
  });
});
describe('changeFile', () => {
  const request = { readStdin: async () => '', requestPath: '/tmp/req.json', root: '/root' };
  test('edit applies one request to an existing file and reports the read-back', async () => {
    const { apply, dependencies } = dependenciesFor(true);
    expect(await changeFile('edit', request, dependencies)).toEqual({
      created: false,
      edits: 2,
      file: '/root/dir/file.txt',
      linesAfter: 5,
      linesBefore: 4,
      readBack: 'match',
      repairs: [],
      verb: 'edit',
    });
    expect(apply).toHaveBeenCalledTimes(1);
  });
  test('write creates a file that does not exist yet', async () => {
    const { dependencies } = dependenciesFor(false);
    const data = await changeFile('write', request, dependencies);
    expect(data.created).toBe(true);
    expect(data.verb).toBe('write');
  });
  test('edit refuses a missing file and write refuses an existing one without applying', async () => {
    const missing = dependenciesFor(false);
    expect(changeFile('edit', request, missing.dependencies)).rejects.toThrow(
      'edit needs an existing file; use write',
    );
    const existing = dependenciesFor(true);
    expect(changeFile('write', request, existing.dependencies)).rejects.toThrow(
      'write only creates new files; use edit',
    );
    expect(missing.apply).not.toHaveBeenCalled();
    expect(existing.apply).not.toHaveBeenCalled();
  });
  test('reads the request from stdin with - and repairs a raw newline in a string', async () => {
    const { apply, dependencies } = dependenciesFor(true);
    const body = '{"file":"/root/dir/file.txt","edits":[{"old":"a","new":"line one\nline two",}]}';
    const data = await changeFile(
      'edit',
      { readStdin: async () => body, requestPath: '-', root: '/root' },
      dependencies,
    );
    expect(data.repairs).toEqual([
      '1 raw newline inside a string fixed',
      '1 comma before a closing bracket fixed',
    ]);
    expect(apply).toHaveBeenCalledWith({
      edits: [{ new: 'line one\nline two', old: 'a' }],
      file: '/root/dir/file.txt',
    });
  });
  test('names the line and column of a request that cannot be read', async () => {
    const { dependencies, apply } = dependenciesFor(true);
    expect(
      changeFile(
        'edit',
        { readStdin: async () => '{"file": oops}', requestPath: '-', root: '/root' },
        dependencies,
      ),
    ).rejects.toThrow('line 1, column 10');
    expect(apply).not.toHaveBeenCalled();
  });
  test('refuses a request path outside the temporary directory', async () => {
    const { dependencies, apply } = dependenciesFor(true);
    expect(
      changeFile(
        'edit',
        { readStdin: async () => '', requestPath: '/work/req.json', root: '/root' },
        dependencies,
      ),
    ).rejects.toThrow('- (the request on stdin) or an absolute request path');
    expect(apply).not.toHaveBeenCalled();
  });
  test('refuses a target outside the approved root', async () => {
    const outside = JSON.stringify({ edits: [{ new: 'b', old: 'a' }], file: '/other/file.txt' });
    const { dependencies, apply } = dependenciesFor(true, outside);
    expect(changeFile('edit', request, dependencies)).rejects.toThrow('inside the approved root');
    expect(apply).not.toHaveBeenCalled();
  });
});
describe('moveToTrash', () => {
  const request = { path: '/root/dir/file.txt', reason: 'superseded', root: '/root' };
  test('moves the path to the trash and appends one manifest row', async () => {
    const { appendManifest, dependencies, movedFrom } = dependenciesFor(true);
    const data = await moveToTrash(request, dependencies);
    expect(data).toEqual({
      destination: '/home/.Trash/file.txt',
      reason: 'superseded',
      sha256: 'abc123',
      source: '/root/dir/file.txt',
    });
    expect(movedFrom).toEqual(['/root/dir/file.txt']);
    expect(JSON.parse(String(appendManifest.mock.calls[0]?.[0]))).toEqual({
      destination: '/home/.Trash/file.txt',
      movedAt: '2026-12-15T00:00:00.000Z',
      reason: 'superseded',
      sha256: 'abc123',
      source: '/root/dir/file.txt',
    });
  });
  test('refuses an outside path, a blank reason and a missing path without moving anything', async () => {
    const { dependencies, movedFrom } = dependenciesFor(true);
    expect(moveToTrash({ ...request, path: '/etc/hosts' }, dependencies)).rejects.toThrow(
      'inside the approved root',
    );
    expect(moveToTrash({ ...request, reason: '  ' }, dependencies)).rejects.toThrow(
      'move needs a reason',
    );
    const absent = dependenciesFor(false);
    expect(moveToTrash(request, absent.dependencies)).rejects.toThrow(
      'move needs an existing path',
    );
    expect(movedFrom).toEqual([]);
    expect(absent.movedFrom).toEqual([]);
  });
});
describe('renderers', () => {
  test('render one line per verb', () => {
    expect(
      renderChange({
        created: true,
        edits: 1,
        file: '/root/a',
        linesAfter: 3,
        linesBefore: 0,
        readBack: 'match',
        repairs: [],
        verb: 'write',
      }),
    ).toBe(
      'status: done (write)\nfile: /root/a\nchange: created, 1 edit(s), 0 -> 3 lines\nread-back: match',
    );
    expect(
      renderChange({
        created: false,
        edits: 2,
        file: '/root/a',
        linesAfter: 3,
        linesBefore: 3,
        readBack: 'match',
        repairs: ['1 comma before a closing bracket fixed'],
        verb: 'edit',
      }),
    ).toContain('status: done (edit)\nfile: /root/a\nchange: changed');
    expect(renderMove({ destination: '/t/a', reason: 'old', sha256: 'h', source: '/root/a' })).toBe(
      'status: done (move)\nsource: /root/a\ndestination: /t/a\nsha256: h\nreason: old',
    );
  });
});
describe('dependency helpers', () => {
  const fileSystemFor = (files: Record<string, string>) => {
    const writes: Record<string, string> = {};
    return {
      fileSystem: {
        exists: async (path: string) => path in files,
        mkdir: async () => undefined,
        readFile: async (path: string, _encoding: BufferEncoding) => {
          const text = files[path];
          if (text === undefined) {
            throw new Error('EISDIR');
          }
          return text;
        },
        rm: async () => {},
        writeFile: async (path: string, content: string) => {
          writes[path] = content;
        },
      },
      writes,
    };
  };
  test('sha256Text digests text and nowIso gives an ISO instant', () => {
    expect(sha256Text('abc')).toHaveLength(64);
    expect(sha256Text('abc')).not.toBe(sha256Text('abd'));
    expect(nowIso()).toMatch(/^\d{4}-\d{2}-\d{2}T/u);
  });
  test('the file hasher hashes a file and marks an unreadable path', async () => {
    const { fileSystem } = fileSystemFor({ '/a': 'abc' });
    const hash = createFileHasher(fileSystem);
    expect(await hash('/a')).toBe(sha256Text('abc'));
    expect(await hash('/dir')).toBe('not-a-file');
  });
  test('the manifest appender creates the file and then appends lines', async () => {
    const created = fileSystemFor({});
    await createManifestAppender(created.fileSystem, '/m.jsonl')('{"a":1}');
    expect(created.writes['/m.jsonl']).toBe('{"a":1}\n');
    const existing = fileSystemFor({ '/m.jsonl': '{"a":1}\n' });
    await createManifestAppender(existing.fileSystem, '/m.jsonl')('{"b":2}');
    expect(existing.writes['/m.jsonl']).toBe('{"a":1}\n{"b":2}\n');
  });
  test('the patch applier passes the request and the dependencies', async () => {
    const apply = mock(async (_request: unknown, _dependencies: unknown) => 'receipt');
    const request = { edits: [], file: '/f' };
    expect(await patchApplier(apply, { id: 1 })(request as never)).toBe('receipt');
    expect(apply).toHaveBeenCalledWith(request, { id: 1 });
  });
});
