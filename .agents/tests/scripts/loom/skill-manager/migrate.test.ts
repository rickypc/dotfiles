import { describe, expect, test } from 'bun:test';
import { runLedgerMigrate } from '../../../../scripts/loom/skill-manager/migrate.js';
import type { FileSystem } from '../../../../utils/filesystem.js';
import { parseLedgerText } from '../../../../utils/quality-engine/ledger.js';
import { sha256Hex } from '../../../../utils/quality-engine/seal.js';

const ROOT = '/agents';
const row = (id: string, status: string, source: string): string =>
  JSON.stringify({ id, measurement: { skillName: 'demo' }, sourceFingerprint: source, status });

const usage = (): string => 'USAGE';

const world = (initial: Record<string, string>, withReaddir = true) => {
  const files = new Map(Object.entries(initial));
  const names = (dir: string): { dirs: Set<string>; files: Set<string> } => {
    const found = { dirs: new Set<string>(), files: new Set<string>() };
    for (const path of files.keys()) {
      if (!path.startsWith(`${dir}/`)) {
        continue;
      }
      const [head, ...rest] = path.slice(dir.length + 1).split('/');
      (rest.length > 0 ? found.dirs : found.files).add(head ?? '');
    }
    return found;
  };
  const fileSystem: FileSystem = {
    exists: async (path) => files.has(path),
    mkdir: async () => undefined,
    ...(withReaddir
      ? {
          readdir: async (dir: string) => {
            const { dirs, files: leaves } = names(dir);
            return [
              ...[...dirs].map((name) => ({ isDirectory: () => true, name })),
              ...[...leaves].map((name) => ({ isDirectory: () => false, name })),
            ];
          },
        }
      : {}),
    readFile: async (path) => {
      const text = files.get(path);
      if (text === undefined) {
        throw new Error('ENOENT');
      }
      return text;
    },
    rm: async () => undefined,
    writeFile: async (path, content) => {
      files.set(path, content);
    },
  };
  return { fileSystem, files };
};

const run = async (args: string[], initial: Record<string, string>, withReaddir = true) => {
  const { fileSystem, files } = world(initial, withReaddir);
  const out: string[] = [];
  await runLedgerMigrate(['ledger-migrate', ...args], (m) => out.push(m), fileSystem, ROOT, usage);
  return { files, report: JSON.parse(out.join('')) as Record<string, unknown> };
};

const baselineText = 'baseline source';
const ledgers = {
  [`${ROOT}/evals/ledger.jsonl`]: `${row('root-baseline-1', 'baseline', sha256Hex('root'))}\n`,
  [`${ROOT}/evals/skills/demo/ledger.jsonl`]: `${row('demo-baseline-1', 'baseline', sha256Hex(baselineText))}\n${row('demo-attempt-2', 'attempt', 'x')}\n`,
  [`${ROOT}/evals/skills/_catalog/ledger.jsonl`]: '{"schema":1}\n',
  [`${ROOT}/evals/skills/empty/notes.md`]: 'no ledger here',
};

describe('ledger-migrate', () => {
  test('previews every training ledger and writes nothing', async () => {
    const { files, report } = await run([], ledgers);
    expect(report.write).toBe(false);
    expect(report.files).toEqual([
      { path: `${ROOT}/evals/ledger.jsonl`, rows: 1 },
      { path: `${ROOT}/evals/skills/demo/ledger.jsonl`, rows: 2 },
    ]);
    expect(Object.keys(report.idMap as object)).toEqual([
      'root-baseline-1',
      'demo-baseline-1',
      'demo-attempt-2',
    ]);
    expect(files.get(`${ROOT}/evals/skills/demo/ledger.jsonl`)).toBe(
      ledgers[`${ROOT}/evals/skills/demo/ledger.jsonl`],
    );
    expect(files.has(`${ROOT}/.snapshots/${sha256Hex(baselineText)}.snapshot.md`)).toBe(false);
    expect(report.missingBaselineSnapshots).toEqual([sha256Hex('root'), sha256Hex(baselineText)]);
  });

  test('writes sealed ledgers and ingests old snapshots by hash', async () => {
    const { files, report } = await run(['--snapshots-from', '/old', '--write'], {
      ...ledgers,
      '/old/repo/mid.snapshot.md': 'mid',
      '/old/repo/owner/demo-baseline-1.snapshot.md': baselineText,
      '/old/repo/owner/readme.md': 'ignored',
      '/old/top.snapshot.md': 'root',
    });
    expect(report).toMatchObject({ snapshotsFound: 3, write: true });
    expect(report.missingBaselineSnapshots).toEqual([]);
    const migrated = parseLedgerText(
      files.get(`${ROOT}/evals/skills/demo/ledger.jsonl`) ?? '',
      'l',
      sha256Hex,
    );
    expect(migrated.map(({ id }) => id)).toEqual(Object.values(report.idMap as object).slice(1));
    expect(files.get(`${ROOT}/.snapshots/${sha256Hex(baselineText)}.snapshot.md`)).toBe(
      baselineText,
    );
  });

  test('counts a baseline snapshot already in the durable store as present', async () => {
    const { report } = await run([], {
      ...ledgers,
      [`${ROOT}/.snapshots/${sha256Hex(baselineText)}.snapshot.md`]: baselineText,
    });
    expect(report.missingBaselineSnapshots).toEqual([sha256Hex('root')]);
  });

  test('migrates only the root ledger when the filesystem cannot list owners', async () => {
    const { report } = await run([], ledgers, false);
    expect(report.files).toEqual([{ path: `${ROOT}/evals/ledger.jsonl`, rows: 1 }]);
  });

  test('reports nothing to migrate when no ledger exists', async () => {
    const { report } = await run([], {});
    expect(report).toMatchObject({ files: [], idMap: {}, snapshotsFound: 0 });
  });

  test('migrates the engine ledger and moves its before and after texts into the hash store', async () => {
    const engineLedger = `${ROOT}/evals/instruction-engine/ledger.jsonl`;
    const row = JSON.stringify({ id: 'old', kind: 'edit', status: 'recorded' });
    const { files, report } = await run(['--write'], {
      [engineLedger]: `${row}\n`,
      [`${ROOT}/evals/instruction-engine/snapshots/old.before.md`]: 'doc',
      [`${ROOT}/evals/instruction-engine/snapshots/notes.txt`]: 'skipped',
    });
    expect(String((report.idMap as Record<string, string>).old)).toMatch(
      /^engine-edit-[0-9a-f]{12}$/u,
    );
    expect(parseLedgerText(files.get(engineLedger) ?? '', 'l', sha256Hex)).toHaveLength(1);
    expect(files.get(`${ROOT}/.snapshots/${sha256Hex('doc')}.snapshot.md`)).toBe('doc');
    expect(report.snapshotsFound).toBe(1);
  });

  test('migrates seal files holding case seals and aggregate receipts as two kinds', async () => {
    const file = `${ROOT}/evals/skills/demo/behavior-seals.jsonl`;
    const seal = JSON.stringify({ caseId: 'c1', passed: true, schema: 1 });
    const aggregate = JSON.stringify({
      aggregateDigest: 'd',
      ownerId: 'skill:demo',
      schemaVersion: 3,
    });
    const { files, report } = await run(['--write'], { [file]: `${seal}\n${aggregate}\n` });
    const rows = parseLedgerText(files.get(file) ?? '', file, sha256Hex);
    expect(rows.map(({ id }) => id.replace(/-[0-9a-f]{12}$/u, ''))).toEqual([
      'seal-c1',
      'aggregate-skill:demo',
    ]);
    expect(Object.keys(report.idMap as object)).toEqual([`${file}:1`, `${file}:2`]);
  });

  test('refuses a seal-file row that is neither a case seal nor an aggregate receipt', async () => {
    const { fileSystem } = world({
      [`${ROOT}/evals/behavior-seals.jsonl`]: '{"schema":2}\n',
    });
    await expect(
      runLedgerMigrate(['ledger-migrate'], () => undefined, fileSystem, ROOT, usage),
    ).rejects.toThrow('neither a case seal nor an aggregate receipt');
  });

  test('refuses an engine row with no kind', async () => {
    const { fileSystem } = world({
      [`${ROOT}/evals/instruction-engine/ledger.jsonl`]: '{"id":"old"}\n',
    });
    await expect(
      runLedgerMigrate(['ledger-migrate'], () => undefined, fileSystem, ROOT, usage),
    ).rejects.toThrow('has no kind to name its id');
  });

  test('refuses unknown flags and a relative snapshot root', async () => {
    const { fileSystem } = world({});
    for (const args of [['--nope'], ['--snapshots-from'], ['--snapshots-from', 'relative']]) {
      await expect(
        runLedgerMigrate(['ledger-migrate', ...args], () => undefined, fileSystem, ROOT, usage),
      ).rejects.toThrow('USAGE');
    }
  });

  test('writes nothing when one row cannot be named', async () => {
    const { fileSystem, files } = world({
      ...ledgers,
      [`${ROOT}/evals/skills/zzz/ledger.jsonl`]: '{"id":"a-1"}\n',
    });
    await expect(
      runLedgerMigrate(['ledger-migrate', '--write'], () => undefined, fileSystem, ROOT, usage),
    ).rejects.toThrow('has no skill name and status');
    expect(files.get(`${ROOT}/evals/skills/demo/ledger.jsonl`)).toBe(
      ledgers[`${ROOT}/evals/skills/demo/ledger.jsonl`],
    );
  });
});
