import type { FileSystem } from '../../filesystem.js';
import { readText, writeText } from '../../filesystem.js';

import { payloadPathFor } from './paths.js';

export interface PayloadPairReceipt {
  readonly artifactExists: boolean;
  readonly payloadBytes: number;
  readonly payloadPath: string;
  readonly roundTrip: boolean;
}

const childPath = (directory: string, name: string): string =>
  directory.endsWith('/') ? `${directory}${name}` : `${directory}/${name}`;

/**
 * Writes the payload beside the artifact at creation time, then reads it back. Anything that can
 * be derived is recorded here instead of being recomputed by a later reader.
 */
export const pairPayload = async (
  fileSystem: FileSystem,
  artifactPath: string,
  payload: string,
): Promise<PayloadPairReceipt> => {
  const artifactExists = await fileSystem.exists(artifactPath);
  if (!artifactExists) {
    throw new Error(`Cannot pair a payload with a missing artifact: ${artifactPath}`);
  }
  const payloadPath = payloadPathFor(artifactPath);
  await writeText(fileSystem, payloadPath, payload);
  const readBack = await readText(fileSystem, payloadPath);
  return {
    artifactExists,
    payloadBytes: Buffer.byteLength(readBack, 'utf8'),
    payloadPath,
    roundTrip: readBack === payload,
  };
};

export const payloadPathsUnder = async (
  fileSystem: FileSystem,
  directory: string,
): Promise<readonly string[]> => {
  const entries = (await fileSystem.readdir?.(directory, { withFileTypes: true })) ?? [];
  const nested: string[] = [];
  for (const entry of entries) {
    const child = childPath(directory, entry.name);
    if (entry.isDirectory()) {
      nested.push(...(await payloadPathsUnder(fileSystem, child)));
    } else if (entry.name.endsWith('.payload.txt')) {
      nested.push(child);
    }
  }
  return nested.sort();
};
