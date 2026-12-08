/**
 * The static measurement every instruction document is read with.
 *
 * These metrics are the token-efficiency objective's before-picture: they are computed from file
 * content alone, never mutate it, and are the inputs the compress and deslop channels must not
 * regress. The estimated-token figure is characters over four, the same household estimate the
 * plan's baseline uses; it is an efficiency signal, not the Gemma count the token ratchet owns.
 */

import matter from 'gray-matter';

const CJK_SCRIPT =
  /[\u3000-\u303f\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff00-\uffef]/gu;

/** The reflow band width every prose line is checked against. */
export const INSTRUCTION_LINE_WIDTH = 100;

export interface DocumentStaticMetrics {
  readonly bytes: number;
  readonly characters: number;
  readonly cjkCharacters: number;
  readonly cjkRatio: number;
  readonly descriptionLength: number | null;
  readonly estimatedTokens: number;
  readonly fenceBlocks: number;
  readonly links: number;
  readonly overWidthLines: number;
}

const descriptionLengthOf = (text: string): number | null => {
  let parsed: matter.GrayMatterFile<string>;
  try {
    parsed = matter(text);
  } catch {
    // A document whose frontmatter is not valid YAML still has a length; the description metric is
    // unknown for it rather than a reason to fail the whole measurement.
    return null;
  }
  if (parsed.data === undefined || parsed.data === null) {
    return null;
  }
  const description = (parsed.data as Record<string, unknown>).description;
  return typeof description === 'string' ? description.trim().length : null;
};

export const staticMetricsOf = (text: string): DocumentStaticMetrics => {
  const characters = [...text].length;
  const cjkCharacters = [...text.matchAll(CJK_SCRIPT)].length;
  return {
    bytes: Buffer.byteLength(text, 'utf8'),
    characters,
    cjkCharacters,
    cjkRatio: cjkCharacters / Math.max(1, characters),
    descriptionLength: descriptionLengthOf(text),
    estimatedTokens: Math.ceil(characters / 4),
    fenceBlocks: (text.match(/^```/gmu)?.length ?? 0) / 2,
    links: text.match(/\]\([^)]+\)/gu)?.length ?? 0,
    overWidthLines: text.split('\n').filter((line) => [...line].length > INSTRUCTION_LINE_WIDTH)
      .length,
  };
};

const sumOf = <Key extends keyof DocumentStaticMetrics>(
  metrics: readonly DocumentStaticMetrics[],
  key: Key,
): number => metrics.reduce((total, row) => total + (Number(row[key]) || 0), 0);

export const staticMetricsTotals = (
  metrics: readonly DocumentStaticMetrics[],
): Omit<DocumentStaticMetrics, 'cjkRatio' | 'descriptionLength'> => ({
  bytes: sumOf(metrics, 'bytes'),
  characters: sumOf(metrics, 'characters'),
  cjkCharacters: sumOf(metrics, 'cjkCharacters'),
  estimatedTokens: sumOf(metrics, 'estimatedTokens'),
  fenceBlocks: sumOf(metrics, 'fenceBlocks'),
  links: sumOf(metrics, 'links'),
  overWidthLines: sumOf(metrics, 'overWidthLines'),
});
