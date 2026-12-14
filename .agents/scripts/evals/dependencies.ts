import { tmpdir } from 'node:os';
import { agentsRootOf } from '../../utils/agents-root.js';
import { isTemporaryRequestPath } from '../../utils/cli/request-path.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import type { FileSystem } from '../../utils/filesystem.js';
import { nodeFileSystem } from '../../utils/filesystem.js';
import type { CommandExecutor } from '../../utils/process.js';
import { bunExecutor } from '../../utils/process.js';

/** The injectable boundaries, so a test never spawns promptfoo or touches the real filesystem. */
export interface EvalsDependencies {
  readonly agentsRoot: string;
  readonly executor: CommandExecutor;
  readonly fileSystem: FileSystem;
  readonly temporaryDirectory: string;
}

export const assertAbsolutePath = (path: string, label: string): void => {
  if (!path.startsWith('/')) {
    throw new UsageError(`The ${label} must be an absolute path.`);
  }
};

export const assertTemporaryPath = (
  path: string,
  temporaryDirectory: string,
  label: string,
): void => {
  if (!isTemporaryRequestPath(path, temporaryDirectory)) {
    throw new UsageError(
      `The ${label} must be an absolute path under the operating-system temporary directory.`,
    );
  }
};

/** A promptfoo configuration must be a `.json` file under the temp directory; promptfoo refuses any other extension. */
export const assertConfigPath = (path: string, temporaryDirectory: string): void => {
  assertTemporaryPath(path, temporaryDirectory, 'config path');
  if (!path.endsWith('.json')) {
    throw new UsageError('The config path must end with .json.');
  }
};

export const defaultDependencies = (): EvalsDependencies => ({
  agentsRoot: agentsRootOf(import.meta.dir),
  executor: bunExecutor,
  fileSystem: nodeFileSystem,
  temporaryDirectory: tmpdir(),
});

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
