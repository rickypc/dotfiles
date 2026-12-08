/**
 * One-time migration of an unsealed ledger onto the core sealed ledger.
 *
 * Every historical field of a row is carried unchanged; only the positional id is replaced by the
 * content-derived id and a seal is added. A row that is already sealed is kept as it is, so running
 * the migration twice is the same as running it once.
 */

import { LedgerError, parseLedgerText, rowSealed, type SealedRow, sealRow } from './ledger.js';
import type { Sha256 } from './seal.js';
import { isRecord } from './shared.js';

export type LabelOf = (fields: Record<string, unknown>, where: string) => string;

export interface LedgerMigration {
  readonly idMap: Readonly<Record<string, string>>;
  readonly rows: number;
  readonly text: string;
}

/** Names a legacy row that carries no id, so a ledger of id-less lines can still be migrated. */
export type LegacyIdOf = (fields: Record<string, unknown>, where: string) => string;

const legacyRowAt = (
  line: string,
  where: string,
  legacyIdOf?: LegacyIdOf,
): Record<string, unknown> & { id: string } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new LedgerError(`${where} is not valid JSON.`);
  }
  if (isRecord(parsed) && parsed.id === undefined && legacyIdOf !== undefined) {
    return { ...parsed, id: legacyIdOf(parsed, where) };
  }
  if (!isRecord(parsed) || typeof parsed.id !== 'string' || !parsed.id.trim()) {
    throw new LedgerError(`${where} is not a ledger entry with an id.`);
  }
  return parsed as Record<string, unknown> & { id: string };
};

export const migrateLedgerText = (
  text: string,
  path: string,
  labelOf: LabelOf,
  sha256: Sha256,
  legacyIdOf?: LegacyIdOf,
): LedgerMigration => {
  const idMap: Record<string, string> = {};
  const rows = text
    .split('\n')
    .map((line, index) => ({ line: line.trim(), where: `${path}:${index + 1}` }))
    .filter(({ line }) => line.length > 0)
    .map(({ line, where }) => {
      const legacy = legacyRowAt(line, where, legacyIdOf);
      const { id, selfSha256, ...fields } = legacy;
      if (typeof selfSha256 === 'string' && rowSealed(legacy as unknown as SealedRow, sha256)) {
        idMap[id] = id;
        return legacy;
      }
      const sealed = sealRow(labelOf(fields, where), fields, sha256);
      idMap[id] = sealed.id;
      return sealed;
    });
  const ids = rows.map((row) => row.id);
  const repeated = ids.find((id, index) => ids.indexOf(id) !== index);
  if (repeated !== undefined) {
    throw new LedgerError(`${path} would hold the row ${repeated} twice after migration.`);
  }
  const migrated = rows.map((row) => `${JSON.stringify(row)}\n`).join('');
  parseLedgerText(migrated, path, sha256);
  return { idMap, rows: rows.length, text: migrated };
};
