/**
 * The one hash and seal module of the quality engine.
 *
 * Every receipt, ledger row, and packet fingerprint in the engine is a sha256 over canonical JSON,
 * so one helper owns the hash and one function owns the seal: keys are sorted at every depth, which
 * keeps the stored file lint-clean and makes the seal independent of object construction order.
 */

import { createHash } from 'node:crypto';

type JsonFormatter = (value: unknown, indent: number, lead: number) => string;

export type Sha256 = (text: string) => string;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

export const canonicalize = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  return isRecord(value)
    ? Object.fromEntries(
        Object.keys(value)
          .sort()
          .map((key) => [key, canonicalize(value[key])]),
      )
    : value;
};

/** The exact text a seal covers: every field except the seal itself, canonicalized. */
export const sealedFields = (fields: object): string => JSON.stringify(canonicalize(fields));

export const sealRecord = <Fields extends object>(
  fields: Fields,
  sha256: Sha256,
): Fields & { readonly selfSha256: string } =>
  canonicalize({ ...fields, selfSha256: sha256(sealedFields(fields)) }) as Fields & {
    readonly selfSha256: string;
  };

export const sha256Hex: Sha256 = (text) => createHash('sha256').update(text).digest('hex');

const JSON_LINE_WIDTH = 100;

const formatArray = (
  value: readonly unknown[],
  indent: number,
  lead: number,
  formatChild: JsonFormatter,
): string => {
  if (value.length === 0) {
    return '[]';
  }
  const inline = JSON.stringify(value).replaceAll(',', ', ');
  if (value.every((item) => !isRecord(item)) && lead + inline.length + 1 <= JSON_LINE_WIDTH) {
    return inline;
  }
  const pad = ' '.repeat(indent);
  const items = value.map((item) => `${pad}  ${formatChild(item, indent + 2, indent + 2)}`);
  return `[\n${items.join(',\n')}\n${pad}]`;
};

const formatObject = (
  value: Record<string, unknown>,
  indent: number,
  formatChild: JsonFormatter,
): string => {
  const pad = ' '.repeat(indent);
  const entries = Object.entries(value).map(([key, child]) => {
    const head = `${pad}  ${JSON.stringify(key)}: `;
    return `${head}${formatChild(child, indent + 2, head.length)}`;
  });
  return entries.length === 0 ? '{}' : `{\n${entries.join(',\n')}\n${pad}}`;
};

function formatJsonValue(value: unknown, indent: number, lead: number): string {
  if (Array.isArray(value)) {
    return formatArray(value, indent, lead, formatJsonValue);
  }
  return isRecord(value) ? formatObject(value, indent, formatJsonValue) : JSON.stringify(value);
}

/** Matches the repository's Biome JSON format: short arrays stay on one line. */
export const formatRecord = (record: object): string => `${formatJsonValue(record, 0, 0)}\n`;

export const sealMatches = (record: { readonly selfSha256: string }, sha256: Sha256): boolean => {
  const { selfSha256, ...fields } = record;
  return selfSha256 === sha256(sealedFields(fields));
};
