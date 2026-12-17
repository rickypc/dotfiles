import type { TaskLogFileSystem } from './filesystem.js';
import { artifactPathFor } from './paths.js';
import { payloadPathsUnder } from './payload.js';

export interface StaleArtifact {
  readonly artifactExists: boolean;
  readonly artifactModifiedAt: number;
  readonly artifactPath: string;
  readonly generatorModifiedAt: number;
  readonly payloadPath: string;
}

export interface StalenessSweepReceipt {
  readonly generatorPath: string;
  readonly staleArtifacts: readonly StaleArtifact[];
  readonly staleCount: number;
  readonly sweptCount: number;
}

/**
 * Reports every artifact whose payload predates the generator's last change. This is the guard
 * behind the `stale-review` failure mode: a rebuilt rule set invalidates every artifact built
 * under the earlier one.
 */
export const sweepStaleArtifacts = async (
  fileSystem: TaskLogFileSystem,
  generatorPath: string,
  directory: string,
): Promise<StalenessSweepReceipt> => {
  const generatorExists = await fileSystem.exists(generatorPath);
  if (!generatorExists) {
    throw new Error(`Staleness sweep requires an existing generator: ${generatorPath}`);
  }
  const directoryExists = await fileSystem.exists(directory);
  if (!directoryExists) {
    throw new Error(`Staleness sweep requires an existing directory: ${directory}`);
  }
  const generatorModifiedAt = await fileSystem.modifiedAt(generatorPath);
  const payloadPaths = await payloadPathsUnder(fileSystem, directory);
  const staleArtifacts: StaleArtifact[] = [];
  for (const payloadPath of payloadPaths) {
    const artifactPath = artifactPathFor(payloadPath);
    if (!(await fileSystem.exists(artifactPath))) {
      continue;
    }
    const payloadModifiedAt = await fileSystem.modifiedAt(payloadPath);
    if (payloadModifiedAt < generatorModifiedAt) {
      staleArtifacts.push({
        artifactExists: true,
        artifactModifiedAt: payloadModifiedAt,
        artifactPath,
        generatorModifiedAt,
        payloadPath,
      });
    }
  }
  return {
    generatorPath,
    staleArtifacts,
    staleCount: staleArtifacts.length,
    sweptCount: payloadPaths.length,
  };
};
