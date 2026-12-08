/**
 * The one-writer store every instruction-engine outcome passes through.
 *
 * One module owns every engine write so a partial batch can never leave half an entry behind:
 * a snapshot file is written only after its row is fully built in memory, and the ledger row is
 * appended only after every snapshot of that row exists. Nothing is ever deleted; a ledger write
 * that fails after its snapshots landed leaves only snapshot files whose content is deterministic
 * from the entry input, so the next write of the same entry regenerates them byte-identically.
 */

import { join } from 'node:path';

import { type FileSystem, readText, writeText } from '../filesystem.js';
import { fingerprint } from './packet.js';

export interface EngineEntryInput {
  readonly after?: string | null;
  readonly before: string;
  readonly document: string;
  readonly kind: EngineEntryKind;
  readonly measurement?: Record<string, unknown>;
  readonly reason?: string;
  readonly receipt?: EngineReceipt;
  readonly specSha256?: string | null;
}

export type EngineEntryKind = 'edit' | 'gate' | 'measure';

export type EngineEntryStatus = 'recorded' | 'rejected';

export interface EngineLedgerEntry {
  readonly afterSha256: string | null;
  readonly beforeSha256: string;
  readonly createdAt: string;
  readonly document: string;
  readonly id: string;
  readonly kind: EngineEntryKind;
  readonly measurement: Record<string, unknown>;
  readonly modelRevision: string;
  readonly readerVersion: string;
  readonly reason: string;
  readonly runtimeBundleSha256: string;
  readonly specSha256: string | null;
  readonly status: EngineEntryStatus;
}

export interface EngineReceipt {
  readonly modelRevision: string;
  readonly readerVersion: string;
  readonly runtimeBundleSha256: string;
}

export interface EngineStatePaths {
  readonly ledgerPath: string;
  readonly snapshotRoot: string;
}

export interface EngineStore {
  readonly append: (input: EngineEntryInput) => Promise<EngineLedgerEntry>;
  readonly paths: EngineStatePaths;
  readonly read: () => Promise<readonly EngineLedgerEntry[]>;
}

/** Appends one row to JSONL text without touching the rows already there, adding a missing newline. */
export const appendRowText = (text: string, row: object): string =>
  `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${JSON.stringify(row)}\n`;

export const engineStatePathsFor = (agentsRoot: string): EngineStatePaths => {
  const root = join(agentsRoot, 'evals', 'instruction-engine');
  return { ledgerPath: join(root, 'ledger.jsonl'), snapshotRoot: join(root, 'snapshots') };
};

export const parseEngineLedger = (content: string): readonly EngineLedgerEntry[] => {
  const rows: EngineLedgerEntry[] = [];
  for (const line of content.split('\n').filter((line) => line.trim() !== '')) {
    try {
      rows.push(JSON.parse(line) as EngineLedgerEntry);
    } catch {}
  }
  return rows;
};

const readLedger = async (
  fileSystem: FileSystem,
  ledgerPath: string,
): Promise<readonly EngineLedgerEntry[]> => {
  if (!(await fileSystem.exists(ledgerPath))) {
    return [];
  }
  return parseEngineLedger(await readText(fileSystem, ledgerPath));
};

const sha256Of = (value: string): string => fingerprint(value);

/** Builds the whole entry in memory; every field is fixed before any file is touched. */
export const buildEngineEntry = (
  input: EngineEntryInput,
  createdAt: string,
  id: string,
): EngineLedgerEntry => ({
  afterSha256: input.after === undefined || input.after === null ? null : sha256Of(input.after),
  beforeSha256: sha256Of(input.before),
  createdAt,
  document: input.document,
  id,
  kind: input.kind,
  measurement: input.measurement ?? {},
  modelRevision: input.receipt?.modelRevision ?? '',
  readerVersion: input.receipt?.readerVersion ?? '',
  reason: input.reason ?? '',
  runtimeBundleSha256: input.receipt?.runtimeBundleSha256 ?? '',
  specSha256: input.specSha256 ?? null,
  status:
    input.after !== undefined && input.after !== null && input.after === input.before
      ? 'rejected'
      : 'recorded',
});

const entryIdFor = (input: EngineEntryInput): string =>
  fingerprint({
    afterSha256: input.after === undefined || input.after === null ? null : sha256Of(input.after),
    beforeSha256: sha256Of(input.before),
    document: input.document,
    kind: input.kind,
  }).slice(0, 32);

export const createEngineStore = (
  fileSystem: FileSystem,
  paths: EngineStatePaths,
  now: () => Date = () => new Date(),
): EngineStore => ({
  append: async (input) => {
    const entry = buildEngineEntry(input, now().toISOString(), entryIdFor(input));
    if (entry.status === 'recorded') {
      await writeText(fileSystem, join(paths.snapshotRoot, `${entry.id}.before.md`), input.before);
      if (input.after !== undefined && input.after !== null) {
        await writeText(fileSystem, join(paths.snapshotRoot, `${entry.id}.after.md`), input.after);
      }
    }
    const existing = await readLedger(fileSystem, paths.ledgerPath);
    await writeText(
      fileSystem,
      paths.ledgerPath,
      appendRowText(existing.map((row) => `${JSON.stringify(row)}\n`).join(''), entry),
    );
    return entry;
  },
  paths,
  read: async () => readLedger(fileSystem, paths.ledgerPath),
});
