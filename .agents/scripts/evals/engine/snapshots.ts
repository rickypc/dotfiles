/**
 * The one durable snapshot store of the quality engine.
 *
 * A snapshot is the full text of a source at one moment, stored under its own sha256 so the same
 * text is stored once and a ledger row finds it from the hash it already carries. The store lives
 * inside the agents root, outside git, so a rollback baseline survives a temporary-directory sweep.
 * A missing or altered snapshot is an error and never an empty baseline.
 */

import { join } from 'node:path';

import { type FileSystem, writeText } from '../../../utils/filesystem.js';
import type { Sha256 } from './seal.js';

export class SnapshotError extends Error {}

export const SNAPSHOT_DIRECTORY = '.snapshots';

export const snapshotPathFor = (root: string, sha256: string): string =>
  join(root, `${sha256}.snapshot.md`);

/** Reads the text stored under a hash and proves it still hashes to that name. */
export const readSnapshot = async (
  fileSystem: Pick<FileSystem, 'readFile'>,
  root: string,
  hash: string,
  sha256: Sha256,
): Promise<string> => {
  const path = snapshotPathFor(root, hash);
  let text: string;
  try {
    text = await fileSystem.readFile(path, 'utf8');
  } catch {
    throw new SnapshotError(`The snapshot is missing: ${path}`);
  }
  if (sha256(text) !== hash) {
    throw new SnapshotError(`The snapshot does not match its hash: ${path}`);
  }
  return text;
};

export const snapshotRootFor = (agentsRoot: string): string => join(agentsRoot, SNAPSHOT_DIRECTORY);

/** Stores the text under its hash and returns that hash; storing the same text twice is a no-op. */
export const writeSnapshot = async (
  fileSystem: FileSystem,
  root: string,
  text: string,
  sha256: Sha256,
): Promise<string> => {
  const hash = sha256(text);
  await writeText(fileSystem, snapshotPathFor(root, hash), text);
  return hash;
};
