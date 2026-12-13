/**
 * review-surface/pairing.ts - Payload pairing, the shared mechanism behind "one text, one fact".
 *
 * The exact payload a generator fed to an artifact is written beside that artifact at creation
 * time, and every later display reads it back out of the pair instead of recomputing it from
 * current rules. A payload that cannot be read back is reported as missing, never guessed.
 *
 * This module is a shared production boundary: the `triage-for-human` skill and the
 * `mandatory-task-log` skill both consume it, so neither forks it.
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

/** One artifact and the payload that was recorded beside it. */
export interface PairedPayload {
  readonly artifact: string;
  readonly payload: string;
  readonly payloadPath: string;
}

/** The sidecar path that carries an artifact's payload. */
export const payloadPathFor = (artifact: string): string => `${artifact}.payload.json`;

/** Reads the payload back out of an artifact's sidecar, or null when it carries none. */
export const readPayload = async (artifact: string): Promise<string | null> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(payloadPathFor(artifact), 'utf8'));
    return typeof parsed === 'string' && parsed.trim().length > 0 ? parsed : null;
  } catch {
    return null;
  }
};

/** Reads many payloads back, keyed by artifact path. */
export const readPayloads = async (
  artifacts: readonly string[],
): Promise<ReadonlyMap<string, string | null>> =>
  new Map(
    await Promise.all(
      artifacts.map(async (artifact) => [artifact, await readPayload(artifact)] as const),
    ),
  );

/**
 * Writes the payload beside the artifact and returns the pair. A blank payload is refused: a blank
 * sidecar would render as a real payload and mislead the reviewer.
 */
export const writePayload = async (artifact: string, payload: string): Promise<PairedPayload> => {
  if (payload.trim().length === 0) {
    throw new Error(`Refusing to pair a blank payload beside ${artifact}.`);
  }
  const payloadPath = payloadPathFor(artifact);
  await mkdir(dirname(payloadPath), { recursive: true });
  await writeFile(payloadPath, `${JSON.stringify(payload)}\n`, 'utf8');
  return { artifact, payload, payloadPath };
};

/** Pairs many payloads in one pass, preserving input order. */
export const pairPayloads = async (
  entries: readonly { readonly artifact: string; readonly payload: string }[],
): Promise<readonly PairedPayload[]> =>
  Promise.all(entries.map(({ artifact, payload }) => writePayload(artifact, payload)));
