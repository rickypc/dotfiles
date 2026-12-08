/**
 * The `pin` verb: the only writer of the channel template manifest.
 *
 * The channel prompts are pinned assets. `pin` measures their hashes through the shared
 * `utils/quality-engine/channels/spec-loader` loader - the same loader every consumer reads - and
 * either reports drift or, with `--write`, records the measured hashes in the manifest. No verb
 * other than `pin` writes a manifest, and no lane reads a manifest to decide a verdict.
 */

import type { CommandBody } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { UsageError } from '../../utils/cli/usage-error.js';
import type { FileSystem } from '../../utils/filesystem.js';
import {
  CHANNEL_IDS,
  channelManifestDrift,
  readChannelSpec,
  writeChannelManifest,
} from '../../utils/quality-engine/channels/spec-loader.js';

export interface PinData {
  readonly channelRows: readonly PinRow[];
  readonly drift: readonly string[];
  readonly manifestPath: string;
  readonly written: boolean;
}

export interface PinDependencies {
  readonly agentsRoot: string;
  readonly fileSystem: FileSystem;
}

export interface PinRow {
  readonly channel: string;
  readonly path: string;
  readonly sha256: string;
  readonly specVersion: string;
}

const channelRowsFor = async (
  agentsRoot: string,
  fileSystem: FileSystem,
): Promise<readonly PinRow[]> =>
  Promise.all(
    CHANNEL_IDS.map(async (channel) => {
      const spec = await readChannelSpec(fileSystem, agentsRoot, channel);
      return {
        channel: spec.channel,
        path: spec.path,
        sha256: spec.sha256,
        specVersion: spec.specVersion,
      };
    }),
  );

export const renderPin = (data: PinData): string => {
  if (data.drift.length > 0) {
    return `pin: ${data.drift.length} drift problem(s)\n${data.drift.join('\n')}`;
  }
  if (data.written) {
    return `pin: wrote ${data.manifestPath}\n`;
  }
  return `pin: no drift\n`;
};

export const pinBody = (dependencies: PinDependencies): CommandBody<PinData> => ({
  arity: [1, 1],
  options: {
    write: {
      description: 'Write the manifest from the measured template hashes.',
      type: 'boolean',
    },
  },
  positionals: 'templates',
  renderText: renderPin,
  run: async (input) => {
    if (input.positionals[0] !== 'templates') {
      throw new UsageError('loom pin accepts exactly the templates namespace.');
    }
    const agentsRoot = input.agentsRoot ?? dependencies.agentsRoot;
    const written = input.values.write === true;
    const channelRows = await channelRowsFor(agentsRoot, dependencies.fileSystem);
    const manifestPath = written
      ? (await writeChannelManifest(dependencies.fileSystem, agentsRoot)).path
      : `${agentsRoot}/templates/loom/manifest.json`;
    const drift = await channelManifestDrift(dependencies.fileSystem, agentsRoot);
    const data: PinData = { channelRows, drift, manifestPath, written };
    if (drift.length > 0) {
      throw new CliError('The channel manifest drifted from its templates.', 1, data);
    }
    return data;
  },
  summary: 'Measure the channel template hashes and, with --write, record them in the manifest.',
});
