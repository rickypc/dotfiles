/**
 * The one sealed append-only ledger of the quality engine.
 *
 * Every row is its fields plus an id derived from those fields and a seal over both, so a row keeps
 * its identity wherever it sits in the file and a hand edit or a reorder is detected on read. A
 * pipeline names a row kind with a label; it never writes its own id scheme, seal, or line format.
 */

import { type FileSystem, readText, writeText } from '../../../utils/filesystem.js';
import { canonicalize, type Sha256, sealedFields } from './seal.js';
import { isRecord } from './shared.js';

export class LedgerError extends Error {}

export interface SealedRow {
  readonly id: string;
  readonly selfSha256: string;
}

const ID_DIGITS = 12;

/** Appends one row to JSONL text without touching the rows already there, adding a missing newline. */
export const appendRowText = (text: string, row: object): string =>
  `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${JSON.stringify(row)}\n`;

/** The id a row's fields earn: the label plus the first digits of their canonical hash. */
export const rowIdFor = (label: string, fields: object, sha256: Sha256): string =>
  `${label}-${sha256(sealedFields(fields)).slice(0, ID_DIGITS)}`;

export const rowSealed = (row: SealedRow, sha256: Sha256): boolean => {
  const { selfSha256, ...fields } = row;
  return selfSha256 === sha256(sealedFields(fields));
};

const rowAt = (line: string, where: string, sha256: Sha256): SealedRow => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    throw new LedgerError(`${where} is not valid JSON.`);
  }
  if (!isRecord(parsed) || typeof parsed.id !== 'string' || !parsed.id.trim()) {
    throw new LedgerError(`${where} is not a ledger entry with an id.`);
  }
  if (typeof parsed.selfSha256 !== 'string' || !rowSealed(parsed as unknown as SealedRow, sha256)) {
    throw new LedgerError(`${where} is not sealed, or it was edited by hand.`);
  }
  return parsed as unknown as SealedRow;
};

/** Reads every row of a ledger text; an unsealed or edited row stops the read with its line. */
export const parseLedgerText = <Row extends SealedRow>(
  content: string,
  path: string,
  sha256: Sha256,
): readonly Row[] =>
  content
    .split('\n')
    .map((line, index) => ({ line: line.trim(), where: `${path}:${index + 1}` }))
    .filter(({ line }) => line.length > 0)
    .map(({ line, where }) => rowAt(line, where, sha256) as Row);

/** Reads a ledger file; a ledger that does not exist yet has no rows. */
export const readLedgerRows = async <Row extends SealedRow>(
  fileSystem: Pick<FileSystem, 'readFile'>,
  path: string,
  sha256: Sha256,
): Promise<readonly Row[]> => {
  let content: string;
  try {
    content = await fileSystem.readFile(path, 'utf8');
  } catch {
    return [];
  }
  return parseLedgerText(content, path, sha256);
};

export const sealRow = <Fields extends object>(
  label: string,
  fields: Fields,
  sha256: Sha256,
): Fields & SealedRow => {
  const identified = { ...fields, id: rowIdFor(label, fields, sha256) };
  return canonicalize({
    ...identified,
    selfSha256: sha256(sealedFields(identified)),
  }) as Fields & SealedRow;
};

/** Seals the fields into a row and appends it; a row the ledger already holds is refused. */
export const appendLedgerRow = async <Fields extends object>(
  fileSystem: FileSystem,
  path: string,
  label: string,
  fields: Fields,
  sha256: Sha256,
): Promise<Fields & SealedRow> => {
  const existing = await readText(fileSystem, path).catch(() => '');
  const row = sealRow(label, fields, sha256);
  if (parseLedgerText(existing, path, sha256).some(({ id }) => id === row.id)) {
    throw new LedgerError(`${path} already holds the row ${row.id}.`);
  }
  await writeText(fileSystem, path, appendRowText(existing, row));
  return row;
};
