import { describe, expect, test } from 'bun:test';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { DirectoryEntry } from '../../../utils/filesystem.js';
import type { TaskLogFileSystem } from '../../../utils/plans/task-log/filesystem.js';
import {
  activeLedgerFor,
  archiveSuperseded,
  assembleHandoff,
  handoffSlotsOf,
  initLedger,
  lessonsOf,
  nodeTaskLogFileSystem,
  pairPayload,
  payloadPathsUnder,
  sweepStaleArtifacts,
  taskSlugProblem,
  verifyLedger,
  workspaceSlugFor,
} from '../../../utils/plans/task-log/index.js';

interface MemoryFile {
  content: string;
  modifiedAt: number;
}

const createMemoryFileSystem = (): TaskLogFileSystem & {
  readonly files: Map<string, MemoryFile>;
} => {
  const files = new Map<string, MemoryFile>();
  let clock = 1000;
  return {
    exists: async (path) =>
      files.has(path) || [...files.keys()].some((key) => key.startsWith(`${path}/`)),
    files,
    mkdir: async () => undefined,
    modifiedAt: async (path) => {
      const file = files.get(path);
      if (file === undefined) {
        throw new Error(`No such file: ${path}`);
      }
      return file.modifiedAt;
    },
    readdir: async (path) => {
      const prefix = path.endsWith('/') ? path : `${path}/`;
      const names = new Set<string>();
      for (const key of files.keys()) {
        if (key.startsWith(prefix)) {
          names.add(key.slice(prefix.length).split('/')[0] ?? '');
        }
      }
      return [...names].sort().map((name) => {
        const isDirectory = [...files.keys()].some((key) => key.startsWith(`${prefix}${name}/`));
        const entry: DirectoryEntry = {
          isDirectory: () => isDirectory,
          name,
        };
        return entry;
      });
    },
    readFile: async (path, encoding) => {
      const file = files.get(path);
      if (file === undefined) {
        throw new Error(`No such file: ${path}`);
      }
      expect(encoding).toBe('utf8');
      return file.content;
    },
    rename: async (from, to) => {
      const file = files.get(from);
      if (file === undefined) {
        throw new Error(`No such file: ${from}`);
      }
      files.delete(from);
      clock += 1;
      files.set(to, { content: file.content, modifiedAt: clock });
    },
    rm: async () => {},
    writeFile: async (path, content) => {
      clock += 1;
      files.set(path, { content: String(content), modifiedAt: clock });
    },
  };
};

const agentsRoot = '/runtime/.agents';
const workspaceSlug = 'Users-owner-work';
const ledgerPath = `${agentsRoot}/plans/${workspaceSlug}/pronunciation-rule-set/RUN-STATE-pronunciation-rule-set.md`;

describe('workspaceSlugFor', () => {
  test('derives one safe path segment from a workspace directory', () => {
    expect(workspaceSlugFor('/Users/owner/work')).toBe('Users-owner-work');
    expect(workspaceSlugFor('/Users/owner/my work/')).toBe('Users-owner-my-work');
  });
});

describe('taskSlugProblem', () => {
  test('accepts hyphenated lowercase slugs and rejects the rest', () => {
    expect(taskSlugProblem('pronunciation-rule-set')).toBeUndefined();
    expect(taskSlugProblem('Bad_Slug')).toContain('lowercase');
    expect(taskSlugProblem('')).toContain('lowercase');
  });
});

describe('initLedger', () => {
  test('scaffolds the resume header and refuses a duplicate', async () => {
    const fileSystem = createMemoryFileSystem();
    const input = { agentsRoot, fileSystem, taskSlug: 'pronunciation-rule-set', workspaceSlug };
    const receipt = await initLedger(input);
    expect(receipt.ledgerPath).toBe(ledgerPath);
    expect(receipt.status).toBe('created');
    const ledger = fileSystem.files.get(ledgerPath)?.content ?? '';
    expect(ledger.startsWith('# SESSION RESUME - read this first')).toBe(true);
    expect(ledger).toContain(`durable|${ledgerPath}`);
    expect(ledger).toContain('verified|no');
    expect(initLedger(input)).rejects.toThrow('Ledger already exists');
  });
});

const slots = (values: readonly string[]): string =>
  ['goal', 'placement', 'skills', 'done']
    .map((name, index) => `${name}|${values[index] ?? ''}`)
    .join('\n');

describe('verifyLedger', () => {
  test('reports missing paths and the unverified recovery recipe', async () => {
    const fileSystem = createMemoryFileSystem();
    await initLedger({ agentsRoot, fileSystem, taskSlug: 'rule-set', workspaceSlug });
    const path = `${agentsRoot}/plans/${workspaceSlug}/rule-set/RUN-STATE-rule-set.md`;
    await fileSystem.writeFile(path, fileSystem.files.get(path)?.content ?? '', 'utf8');
    const receipt = await verifyLedger(fileSystem, path);
    expect(receipt.ledgerExists).toBe(true);
    expect(receipt.status).toBe('unverified');
    expect(receipt.recoveryRecipe).toEqual([]);
  });

  test('returns verified once the recipe is marked run', async () => {
    const fileSystem = createMemoryFileSystem();
    await fileSystem.writeFile(
      ledgerPath,
      [
        '# SESSION RESUME - read this first',
        '<!-- task-log:locations',
        `${ledgerPath}`,
        '-->',
        '<!-- task-log:recovery',
        'verified|yes',
        'bun run build',
        '-->',
      ].join('\n'),
      'utf8',
    );
    const receipt = await verifyLedger(fileSystem, ledgerPath);
    expect(receipt.status).toBe('verified');
    expect(receipt.recoveryRecipe).toEqual(['bun run build']);
    expect(receipt.locations).toEqual([{ exists: true, kind: 'durable', path: ledgerPath }]);
  });

  test('reports an absent ledger instead of guessing', async () => {
    const receipt = await verifyLedger(createMemoryFileSystem(), '/missing/RUN-STATE-x.md');
    expect(receipt.ledgerExists).toBe(false);
    expect(receipt.status).toBe('unverified');
  });
});

describe('pairPayload', () => {
  test('writes the payload beside the artifact and reads it back', async () => {
    const fileSystem = createMemoryFileSystem();
    const artifact = `${agentsRoot}/plans/${workspaceSlug}/gen1.wav`;
    await fileSystem.writeFile(artifact, 'RIFF', 'utf8');
    const receipt = await pairPayload(fileSystem, artifact, 'wimalek (soft k, but wrong e)');
    expect(receipt.payloadPath).toBe(`${artifact}.payload.txt`);
    expect(receipt.roundTrip).toBe(true);
    expect(receipt.payloadBytes).toBeGreaterThan(0);
    expect(fileSystem.files.get(`${artifact}.payload.txt`)?.content).toBe(
      'wimalek (soft k, but wrong e)',
    );
  });

  test('refuses to pair with a missing artifact', async () => {
    expect(pairPayload(createMemoryFileSystem(), '/absent/gen.wav', 'payload')).rejects.toThrow(
      'Cannot pair a payload with a missing artifact',
    );
  });
});

describe('sweepStaleArtifacts', () => {
  test('reports artifacts whose payload predates the generator', async () => {
    const fileSystem = createMemoryFileSystem();
    const generator = `${agentsRoot}/plans/${workspaceSlug}/rules.json`;
    const artifacts = `${agentsRoot}/plans/${workspaceSlug}/renders`;
    await fileSystem.writeFile(`${artifacts}/gen1.wav`, 'RIFF', 'utf8');
    await fileSystem.writeFile(`${artifacts}/gen1.wav.payload.txt`, 'old payload', 'utf8');
    await fileSystem.writeFile(generator, '{"rules":2}', 'utf8');
    const receipt = await sweepStaleArtifacts(fileSystem, generator, artifacts);
    expect(receipt.sweptCount).toBe(1);
    expect(receipt.staleCount).toBe(1);
    expect(receipt.staleArtifacts[0]?.artifactPath).toBe(`${artifacts}/gen1.wav`);
  });

  test('reports nothing when every payload is newer than the generator', async () => {
    const fileSystem = createMemoryFileSystem();
    const generator = `${agentsRoot}/plans/${workspaceSlug}/rules.json`;
    const artifacts = `${agentsRoot}/plans/${workspaceSlug}/renders`;
    await fileSystem.writeFile(generator, '{"rules":1}', 'utf8');
    await fileSystem.writeFile(`${artifacts}/gen1.wav`, 'RIFF', 'utf8');
    await fileSystem.writeFile(`${artifacts}/gen1.wav.payload.txt`, 'fresh payload', 'utf8');
    const receipt = await sweepStaleArtifacts(fileSystem, generator, artifacts);
    expect(receipt.staleCount).toBe(0);
    expect(receipt.sweptCount).toBe(1);
  });

  test('stops when the generator is missing', async () => {
    const fileSystem = createMemoryFileSystem();
    await fileSystem.writeFile(`${agentsRoot}/plans/${workspaceSlug}/renders`, '', 'utf8');
    expect(
      sweepStaleArtifacts(
        fileSystem,
        '/absent/rules.json',
        `${agentsRoot}/plans/${workspaceSlug}/renders`,
      ),
    ).rejects.toThrow('existing generator');
  });
});

describe('archiveSuperseded', () => {
  test('previews the destination and then moves the source', async () => {
    const fileSystem = createMemoryFileSystem();
    const source = `${agentsRoot}/plans/${workspaceSlug}/renders/gen1.wav`;
    const archiveRoot = `${agentsRoot}/plans/${workspaceSlug}/renders`;
    await fileSystem.writeFile(source, 'RIFF', 'utf8');
    const preview = await archiveSuperseded(fileSystem, source, archiveRoot);
    expect(preview.status).toBe('previewed');
    expect(preview.archivePath).toBe(`${archiveRoot}/_stale-gen1-wav/gen1.wav`);
    expect(fileSystem.files.has(source)).toBe(true);
    const moved = await archiveSuperseded(fileSystem, source, archiveRoot, { write: true });
    expect(moved.status).toBe('moved');
    expect(fileSystem.files.has(source)).toBe(false);
    expect(fileSystem.files.has(moved.archivePath)).toBe(true);
  });

  test('appends a collision suffix after the complete basename', async () => {
    const fileSystem = createMemoryFileSystem();
    const source = `${agentsRoot}/plans/${workspaceSlug}/renders/gen2.wav`;
    const archiveRoot = `${agentsRoot}/plans/${workspaceSlug}/renders`;
    await fileSystem.writeFile(source, 'RIFF', 'utf8');
    await fileSystem.writeFile(`${archiveRoot}/_stale-gen2-wav/gen2.wav`, 'older', 'utf8');
    const moved = await archiveSuperseded(fileSystem, source, archiveRoot, { write: true });
    expect(moved.archivePath).toBe(`${archiveRoot}/_stale-gen2-wav/gen2.wav.1`);
  });

  test('refuses a relative or missing source', async () => {
    const fileSystem = createMemoryFileSystem();
    expect(archiveSuperseded(fileSystem, 'relative.wav', '/archive')).rejects.toThrow(
      'absolute path',
    );
    expect(archiveSuperseded(fileSystem, '/absent.wav', '/archive')).rejects.toThrow(
      'missing source',
    );
  });
});

describe('assembleHandoff', () => {
  const ledgerWith = (slots: string, lessons: readonly string[]): string =>
    [
      '# SESSION RESUME - read this first',
      '<!-- task-log:lessons',
      ...lessons,
      '-->',
      '<!-- task-log:handoff',
      ...slots.split('\n'),
      '-->',
    ].join('\n');

  test('emits the self-contained prompt from the distilled lessons', async () => {
    const fileSystem = createMemoryFileSystem();
    const output = `${agentsRoot}/plans/${workspaceSlug}/HANDOFF.md`;
    await fileSystem.writeFile(
      ledgerPath,
      ledgerWith(
        [
          'goal|Formalize session continuity',
          'placement|~/.agents/skills/',
          'skills|skill-manager',
          'done|The gate passes',
        ].join('\n'),
        ['lesson one', 'lesson two'],
      ),
      'utf8',
    );
    const receipt = await assembleHandoff(fileSystem, ledgerPath, output);
    expect(receipt.lessonCount).toBe(2);
    const prompt = fileSystem.files.get(output)?.content ?? '';
    expect(prompt).toContain('# HANDOFF PROMPT - Formalize session continuity');
    expect(prompt).toContain('- lesson one');
    expect(prompt).toContain('Definition of done');
  });

  test('stops when a handoff slot is empty', async () => {
    const fileSystem = createMemoryFileSystem();
    await fileSystem.writeFile(
      ledgerPath,
      ledgerWith(slots(['', '', '', '']), ['lesson one']),
      'utf8',
    );
    expect(assembleHandoff(fileSystem, ledgerPath, `${agentsRoot}/plans/out.md`)).rejects.toThrow(
      'handoff slots are empty',
    );
  });

  test('stops when the ledger has no distilled lessons', async () => {
    const fileSystem = createMemoryFileSystem();
    await fileSystem.writeFile(ledgerPath, ledgerWith(slots(['A', 'B', 'C', 'D']), []), 'utf8');
    expect(assembleHandoff(fileSystem, ledgerPath, `${agentsRoot}/plans/out.md`)).rejects.toThrow(
      'no distilled lessons',
    );
  });
});

describe('active ledger resolution', () => {
  test('resolves a ledger named for its task slug inside a differently named folder', async () => {
    const fileSystem = createMemoryFileSystem();
    const workspaceRoot = `${agentsRoot}/plans/${workspaceSlug}`;
    await fileSystem.writeFile(
      `${workspaceRoot}/supertonic-3-prototype/RUN-STATE-task-log.md`,
      'resume',
      'utf8',
    );
    const found = await activeLedgerFor(fileSystem, agentsRoot, workspaceSlug);
    expect(found).toBe(`${workspaceRoot}/supertonic-3-prototype/RUN-STATE-task-log.md`);
  });

  test('resolves a nested ledger two levels below the workspace root', async () => {
    const fileSystem = createMemoryFileSystem();
    const workspaceRoot = `${agentsRoot}/plans/${workspaceSlug}`;
    await fileSystem.writeFile(
      `${workspaceRoot}/parent/child/RUN-STATE-child.md`,
      'resume',
      'utf8',
    );
    const found = await activeLedgerFor(fileSystem, agentsRoot, workspaceSlug);
    expect(found).toBe(`${workspaceRoot}/parent/child/RUN-STATE-child.md`);
  });

  test('prefers the newest ledger when several exist', async () => {
    const fileSystem = createMemoryFileSystem();
    const workspaceRoot = `${agentsRoot}/plans/${workspaceSlug}`;
    await fileSystem.writeFile(`${workspaceRoot}/older/RUN-STATE-older.md`, 'older', 'utf8');
    await fileSystem.writeFile(`${workspaceRoot}/newer/RUN-STATE-newer.md`, 'newer', 'utf8');
    const found = await activeLedgerFor(fileSystem, agentsRoot, workspaceSlug);
    expect(found).toBe(`${workspaceRoot}/newer/RUN-STATE-newer.md`);
  });

  test('stops naming the scanned root when no ledger exists', async () => {
    const fileSystem = createMemoryFileSystem();
    expect(activeLedgerFor(fileSystem, agentsRoot, workspaceSlug)).rejects.toThrow(
      `No ledger exists under ${agentsRoot}/plans/${workspaceSlug}`,
    );
  });

  test('does not resolve a non-ledger markdown file', async () => {
    const fileSystem = createMemoryFileSystem();
    await fileSystem.writeFile(
      `${agentsRoot}/plans/${workspaceSlug}/task/FINDINGS.md`,
      'notes',
      'utf8',
    );
    expect(activeLedgerFor(fileSystem, agentsRoot, workspaceSlug)).rejects.toThrow(
      'No ledger exists',
    );
  });
});

describe('edge-case guards', () => {
  test('initLedger refuses an invalid task slug instead of writing a folder', async () => {
    const fileSystem = createMemoryFileSystem();
    const reason = await initLedger({
      agentsRoot,
      fileSystem,
      taskSlug: 'Bad_Slug',
      workspaceSlug,
    }).catch((error: unknown) => String(error));
    expect(reason).toContain('the task slug must be lowercase');
  });

  test('verifyLedger refuses a relative ledger path', async () => {
    const reason = await verifyLedger(createMemoryFileSystem(), 'relative/RUN-STATE-x.md').catch(
      (error: unknown) => String(error),
    );
    expect(reason).toContain('must be absolute');
  });

  test('a marker that is absent or unterminated yields no block', async () => {
    const fileSystem = createMemoryFileSystem();
    await fileSystem.writeFile(ledgerPath, 'no markers at all', 'utf8');
    expect(lessonsOf(await fileSystem.readFile(ledgerPath, 'utf8'))).toEqual([]);
    await fileSystem.writeFile(ledgerPath, '<!-- task-log:lessons\nunterminated', 'utf8');
    expect(lessonsOf(await fileSystem.readFile(ledgerPath, 'utf8'))).toEqual([]);
    expect(handoffSlotsOf(await fileSystem.readFile(ledgerPath, 'utf8'))).toEqual({});
  });

  test('a sweep stops when the artifact directory is missing', async () => {
    const fileSystem = createMemoryFileSystem();
    const generator = `${agentsRoot}/plans/${workspaceSlug}/rules.json`;
    await fileSystem.writeFile(generator, '{}', 'utf8');
    const reason = await sweepStaleArtifacts(
      fileSystem,
      generator,
      `${agentsRoot}/plans/${workspaceSlug}/absent`,
    ).catch((error: unknown) => String(error));
    expect(reason).toContain('requires an existing directory');
  });

  test('a sweep skips a payload whose artifact is gone', async () => {
    const fileSystem = createMemoryFileSystem();
    const generator = `${agentsRoot}/plans/${workspaceSlug}/rules.json`;
    const artifacts = `${agentsRoot}/plans/${workspaceSlug}/renders`;
    await fileSystem.writeFile(`${artifacts}/gen1.wav.payload.txt`, 'orphan payload', 'utf8');
    await fileSystem.writeFile(generator, '{}', 'utf8');
    const receipt = await sweepStaleArtifacts(fileSystem, generator, artifacts);
    expect(receipt.sweptCount).toBe(1);
    expect(receipt.staleCount).toBe(0);
  });

  test('a payload search descends into nested directories', async () => {
    const fileSystem = createMemoryFileSystem();
    const artifacts = `${agentsRoot}/plans/${workspaceSlug}/renders`;
    await fileSystem.writeFile(`${artifacts}/gen1/gen1.wav`, 'RIFF', 'utf8');
    await fileSystem.writeFile(`${artifacts}/gen1/gen1.wav.payload.txt`, 'payload', 'utf8');
    await fileSystem.writeFile(`${artifacts}/gen2.wav.payload.txt`, 'payload', 'utf8');
    const found = await payloadPathsUnder(fileSystem, artifacts);
    expect(found).toEqual([
      `${artifacts}/gen1/gen1.wav.payload.txt`,
      `${artifacts}/gen2.wav.payload.txt`,
    ]);
  });

  test('an archive stops at the collision limit and names the directory', async () => {
    const fileSystem = createMemoryFileSystem();
    const source = `${agentsRoot}/plans/${workspaceSlug}/renders/gen9.wav`;
    const archiveRoot = `${agentsRoot}/plans/${workspaceSlug}/renders`;
    const archiveDirectory = `${archiveRoot}/_stale-gen9-wav`;
    await fileSystem.writeFile(source, 'RIFF', 'utf8');
    for (let suffix = 0; suffix <= 200; suffix += 1) {
      const name = suffix === 0 ? 'gen9.wav' : `gen9.wav.${suffix}`;
      await fileSystem.writeFile(`${archiveDirectory}/${name}`, 'older', 'utf8');
    }
    const reason = await archiveSuperseded(fileSystem, source, archiveRoot, {
      write: true,
    }).catch((error: unknown) => String(error));
    expect(reason).toContain(`Archive destination collision limit reached in ${archiveDirectory}.`);
  });
});

describe('the node task-log filesystem', () => {
  test('renames a real file and reports its modification time', async () => {
    const root = await mkdtemp(join(tmpdir(), 'task-log-fs-'));
    const source = join(root, 'a.txt');
    const target = join(root, 'b.txt');
    await nodeTaskLogFileSystem.writeFile(source, 'hello', 'utf8');
    await nodeTaskLogFileSystem.rename(source, target);
    expect(await nodeTaskLogFileSystem.exists(source)).toBe(false);
    expect(await nodeTaskLogFileSystem.exists(target)).toBe(true);
    expect(await nodeTaskLogFileSystem.readFile(target, 'utf8')).toBe('hello');
    expect(await nodeTaskLogFileSystem.modifiedAt(target)).toBeGreaterThan(0);
  });
});
