/**
 * The channel spec loader.
 *
 * A channel prompt is a versioned template asset under `<agents-root>/templates/loom/`,
 * never a string literal inside a script. The loader reads a template, measures its sha256, and
 * reads the spec version from its frontmatter, so two runs are only compared when both used the
 * identical instrument. The manifest is written by the engine's `templates hash` verb and by
 * nothing else.
 */

import { join } from 'node:path';

import { type FileSystem, readText, writeText } from '../../../../utils/filesystem.js';
import { sha256Hex } from '../seal.js';

export const CHANNEL_IDS = ['compress', 'deslop', 'matrix'] as const;

export type ChannelId = (typeof CHANNEL_IDS)[number];

export const CHANNEL_DIRECTORY = 'loom';

export const TEMPLATES_DIRECTORY = 'templates';

export interface ChannelManifest {
  readonly channels: Readonly<
    Record<
      ChannelId,
      { readonly path: string; readonly sha256: string; readonly specVersion: string }
    >
  >;
  readonly manifestVersion: number;
}

export interface ChannelSpec {
  readonly channel: ChannelId;
  readonly path: string;
  readonly sha256: string;
  readonly specVersion: string;
  readonly text: string;
}

export const MANIFEST_VERSION = 1;

export const isChannelId = (value: string): value is ChannelId =>
  (CHANNEL_IDS as readonly string[]).includes(value);

/** The manifest records a repository-relative path so one manifest serves every checkout. */
export const relativeTemplatePathFor = (channel: ChannelId): string =>
  join(TEMPLATES_DIRECTORY, CHANNEL_DIRECTORY, `${channel}.md`);

const specVersionOf = (text: string, channel: ChannelId): string => {
  const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---/u.exec(text);
  if (frontmatter === null) {
    return channel;
  }
  const version = /^\s*spec-version:\s*(.+)$/mu.exec(frontmatter[1] ?? '');
  return version === null ? channel : (version[1] ?? '').trim();
};

export const templatesRootFor = (agentsRoot: string): string =>
  join(agentsRoot, TEMPLATES_DIRECTORY, CHANNEL_DIRECTORY);

export const manifestPathFor = (agentsRoot: string): string =>
  join(templatesRootFor(agentsRoot), 'manifest.json');

export const readChannelManifest = async (
  fileSystem: FileSystem,
  agentsRoot: string,
): Promise<ChannelManifest | string> => {
  const path = manifestPathFor(agentsRoot);
  if (!(await fileSystem.exists(path))) {
    return `${path} is missing; run the engine's templates hash verb to write it.`;
  }
  let parsed: ChannelManifest;
  try {
    parsed = JSON.parse(await readText(fileSystem, path)) as ChannelManifest;
  } catch {
    return `${path} is not valid JSON.`;
  }
  if (parsed.manifestVersion !== MANIFEST_VERSION || parsed.channels === undefined) {
    return `${path} does not declare manifest version ${MANIFEST_VERSION} with a channels map.`;
  }
  return parsed;
};

export const templatePathFor = (agentsRoot: string, channel: ChannelId): string =>
  join(templatesRootFor(agentsRoot), `${channel}.md`);

export const readChannelSpec = async (
  fileSystem: FileSystem,
  agentsRoot: string,
  channel: ChannelId,
): Promise<ChannelSpec> => {
  const path = templatePathFor(agentsRoot, channel);
  const text = await readText(fileSystem, path);
  return {
    channel,
    path,
    sha256: sha256Hex(text),
    specVersion: specVersionOf(text, channel),
    text,
  };
};

export const channelManifestDrift = async (
  fileSystem: FileSystem,
  agentsRoot: string,
): Promise<readonly string[]> => {
  const manifest = await readChannelManifest(fileSystem, agentsRoot);
  if (typeof manifest === 'string') {
    return [manifest];
  }
  const problems: string[] = [];
  for (const channel of CHANNEL_IDS) {
    const entry = manifest.channels[channel];
    if (entry === undefined) {
      problems.push(`${manifestPathFor(agentsRoot)} has no ${channel} entry.`);
      continue;
    }
    const templateExists = await fileSystem.exists(templatePathFor(agentsRoot, channel));
    if (!templateExists) {
      problems.push(`${templatePathFor(agentsRoot, channel)} is missing.`);
      continue;
    }
    const spec = await readChannelSpec(fileSystem, agentsRoot, channel);
    if (entry.sha256 !== spec.sha256) {
      problems.push(
        `${channel} manifest sha256 ${entry.sha256} does not match the template ${spec.sha256}; run templates hash.`,
      );
    }
    if (entry.specVersion !== spec.specVersion) {
      problems.push(
        `${channel} manifest spec version ${entry.specVersion} does not match the template ${spec.specVersion}; run templates hash.`,
      );
    }
  }
  return problems;
};

export const writeChannelManifest = async (
  fileSystem: FileSystem,
  agentsRoot: string,
): Promise<{ readonly manifest: ChannelManifest; readonly path: string }> => {
  const channels = Object.fromEntries(
    await Promise.all(
      CHANNEL_IDS.map(async (channel) => {
        const spec = await readChannelSpec(fileSystem, agentsRoot, channel);
        return [
          channel,
          {
            path: relativeTemplatePathFor(channel),
            sha256: spec.sha256,
            specVersion: spec.specVersion,
          },
        ];
      }),
    ),
  ) as ChannelManifest['channels'];
  const manifest: ChannelManifest = { channels, manifestVersion: MANIFEST_VERSION };
  const path = manifestPathFor(agentsRoot);
  await writeText(fileSystem, path, `${JSON.stringify(manifest, null, 2)}\n`);
  return { manifest, path };
};
