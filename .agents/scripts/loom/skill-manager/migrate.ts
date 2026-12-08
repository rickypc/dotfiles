/**
 * `skill ledger-migrate`: the one-time move of every training ledger onto the sealed core ledger.
 *
 * Without `--write` it only reports what would change and refuses nothing it cannot undo. With
 * `--write` it rewrites each ledger once, only after every ledger migrated cleanly in memory, and
 * with `--snapshots-from` it also copies the old temporary snapshots into the durable store by hash.
 */

import { join } from 'node:path';
import { type FileSystem, readText, writeText } from '../../../utils/filesystem.js';
import { migrateLedgerText } from '../../../utils/quality-engine/ledger-migration.js';
import { sha256Hex } from '../../../utils/quality-engine/seal.js';
import {
  snapshotPathFor,
  snapshotRootFor,
  writeSnapshot,
} from '../../../utils/quality-engine/snapshots.js';

interface Flags {
  readonly snapshotsFrom?: string;
  readonly write: boolean;
}

interface Migrated {
  readonly baselineSources: readonly string[];
  readonly idMap: Readonly<Record<string, string>>;
  readonly path: string;
  readonly rows: number;
  readonly text: string;
}

const ENGINE_LEDGER = join('evals', 'instruction-engine', 'ledger.jsonl');
const SEAL_LEDGER = 'behavior-seals.jsonl';
const ENGINE_SNAPSHOTS = join('evals', 'instruction-engine', 'snapshots');

// The catalog ledger holds routing receipts and belongs to the routing pipeline, not to training.
const SKIPPED_OWNERS = new Set(['_catalog']);

const engineLabelOf = (fields: Record<string, unknown>, where: string): string => {
  if (typeof fields.kind !== 'string') {
    throw new Error(`${where} has no kind to name its id.`);
  }
  return `engine-${fields.kind}`;
};

// The engine ledger kept its before and after texts beside it; they move into the hash store too.
const engineSnapshotTexts = async (fileSystem: FileSystem, root: string): Promise<string[]> => {
  const dir = join(root, ENGINE_SNAPSHOTS);
  const entries = (await fileSystem.readdir?.(dir, { withFileTypes: true })) ?? [];
  return Promise.all(
    entries
      .filter((entry) => !entry.isDirectory() && entry.name.endsWith('.md'))
      .map((entry) => readText(fileSystem, join(dir, entry.name))),
  );
};

const flagsFor = (args: readonly string[], usage: () => string): Flags => {
  let write = false;
  let snapshotsFrom: string | undefined;
  for (let index = 1; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--write') {
      write = true;
    } else if (arg === '--snapshots-from' && args[index + 1]?.startsWith('/')) {
      snapshotsFrom = args[index + 1];
      index += 1;
    } else {
      throw new Error(usage());
    }
  }
  return { ...(snapshotsFrom ? { snapshotsFrom } : {}), write };
};

const ledgerPathsFor = async (fileSystem: FileSystem, root: string): Promise<string[]> => {
  const owners = await (fileSystem.readdir?.(join(root, 'evals', 'skills'), {
    withFileTypes: true,
  }) ?? Promise.resolve([]));
  const candidates = [
    join(root, 'evals', 'ledger.jsonl'),
    join(root, ENGINE_LEDGER),
    join(root, 'evals', SEAL_LEDGER),
    ...owners
      .filter((entry) => entry.isDirectory() && !SKIPPED_OWNERS.has(entry.name))
      .flatMap((entry) => [
        join(root, 'evals', 'skills', entry.name, 'ledger.jsonl'),
        join(root, 'evals', 'skills', entry.name, SEAL_LEDGER),
      ]),
  ];
  const present = await Promise.all(candidates.map((path) => fileSystem.exists(path)));
  return candidates.filter((_, index) => present[index]);
};

// A seal file holds two row kinds with no ids: case seals and aggregate receipts.
const sealLabelOf = (fields: Record<string, unknown>, where: string): string => {
  if (fields.schema === 1 && typeof fields.caseId === 'string') {
    return `seal-${fields.caseId}`;
  }
  if (typeof fields.aggregateDigest === 'string' && typeof fields.ownerId === 'string') {
    return `aggregate-${fields.ownerId}`;
  }
  throw new Error(`${where} is neither a case seal nor an aggregate receipt.`);
};

const snapshotFilesIn = async (fileSystem: FileSystem, root: string): Promise<string[]> => {
  const list = async (dir: string): Promise<{ dirs: string[]; files: string[] }> => {
    const entries = (await fileSystem.readdir?.(dir, { withFileTypes: true })) ?? [];
    return {
      dirs: entries.filter((entry) => entry.isDirectory()).map((entry) => join(dir, entry.name)),
      files: entries
        .filter((entry) => !entry.isDirectory() && entry.name.endsWith('.snapshot.md'))
        .map((entry) => join(dir, entry.name)),
    };
  };
  const top = await list(root);
  const owners = await Promise.all(top.dirs.map(list));
  const leaves = await Promise.all(owners.flatMap(({ dirs }) => dirs).map(list));
  return [
    ...top.files,
    ...owners.flatMap(({ files }) => files),
    ...leaves.flatMap(({ files }) => files),
  ];
};

const trainingLabelOf = (fields: Record<string, unknown>, where: string): string => {
  const measurement = fields.measurement as { skillName?: unknown } | undefined;
  const { status } = fields;
  if (typeof measurement?.skillName !== 'string' || typeof status !== 'string') {
    throw new Error(`${where} has no skill name and status to name its id.`);
  }
  return `${measurement.skillName}-${status}`;
};

const migrateFile = async (fileSystem: FileSystem, path: string): Promise<Migrated> => {
  const sealFile = path.endsWith(SEAL_LEDGER);
  const migration = migrateLedgerText(
    await readText(fileSystem, path),
    path,
    sealFile ? sealLabelOf : path.endsWith(ENGINE_LEDGER) ? engineLabelOf : trainingLabelOf,
    sha256Hex,
    sealFile ? (_fields, where) => where : undefined,
  );
  const rows = migration.text
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { sourceFingerprint?: string; status?: string });
  return {
    baselineSources: rows
      .filter((row) => row.status === 'baseline')
      .map((row) => String(row.sourceFingerprint)),
    idMap: migration.idMap,
    path,
    rows: migration.rows,
    text: migration.text,
  };
};

export const runLedgerMigrate = async (
  args: readonly string[],
  write: (message: string) => void,
  fileSystem: FileSystem,
  root: string,
  usage: () => string,
): Promise<void> => {
  const flags = flagsFor(args, usage);
  const migrated = await Promise.all(
    (await ledgerPathsFor(fileSystem, root)).map((path) => migrateFile(fileSystem, path)),
  );
  const snapshotRoot = snapshotRootFor(root);
  const sources = [
    ...(flags.snapshotsFrom
      ? await Promise.all(
          (await snapshotFilesIn(fileSystem, flags.snapshotsFrom)).map((path) =>
            readText(fileSystem, path),
          ),
        )
      : []),
    ...(await engineSnapshotTexts(fileSystem, root)),
  ];
  const held = new Set(sources.map((text) => sha256Hex(text)));
  const missing = (
    await Promise.all(
      migrated
        .flatMap(({ baselineSources }) => baselineSources)
        .map(async (hash) =>
          held.has(hash) || (await fileSystem.exists(snapshotPathFor(snapshotRoot, hash)))
            ? undefined
            : hash,
        ),
    )
  ).filter((hash): hash is string => hash !== undefined);
  if (flags.write) {
    await Promise.all(
      sources.map((text) => writeSnapshot(fileSystem, snapshotRoot, text, sha256Hex)),
    );
    await Promise.all(migrated.map(({ path, text }) => writeText(fileSystem, path, text)));
  }
  write(
    JSON.stringify(
      {
        files: migrated.map(({ path, rows }) => ({ path, rows })),
        idMap: Object.assign({}, ...migrated.map(({ idMap }) => idMap)),
        missingBaselineSnapshots: [...new Set(missing)],
        snapshotsFound: held.size,
        write: flags.write,
      },
      null,
      2,
    ),
  );
};
