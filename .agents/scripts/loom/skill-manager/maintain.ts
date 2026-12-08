import type { FileSystem } from '../../../utils/filesystem.js';
import { balanceSets } from '../../../utils/skill-manager/balance.js';
import { registerDocuments } from '../../../utils/skill-manager/register.js';

type Writer = (message: string) => void;

const listing = (fileSystem: FileSystem): Parameters<typeof balanceSets>[0] => {
  const { readdir } = fileSystem;
  if (readdir === undefined) {
    throw new Error('This file system cannot list directories.');
  }
  return { readdir, readFile: fileSystem.readFile, writeFile: fileSystem.writeFile };
};

const split = (
  args: readonly string[],
  usage: () => string,
): { readonly paths: readonly string[]; readonly root: string; readonly write: boolean } => {
  const rest = args.slice(1);
  const [root, ...paths] = rest.filter((arg) => arg !== '--write');
  if (!root?.startsWith('/')) {
    throw new Error(usage());
  }
  return { paths, root, write: rest.includes('--write') };
};

export const runBalance = async (
  args: readonly string[],
  write: Writer,
  fileSystem: FileSystem,
  usage: () => string,
): Promise<void> => {
  const { paths, root, write: apply } = split(args, usage);
  if (paths.length > 0) {
    throw new Error(usage());
  }
  write(JSON.stringify(await balanceSets(listing(fileSystem), root, { write: apply }), null, 2));
};

export const runRegister = async (
  args: readonly string[],
  write: Writer,
  fileSystem: FileSystem,
  usage: () => string,
): Promise<void> => {
  const { paths, root, write: apply } = split(args, usage);
  if (paths.length === 0) {
    throw new Error(usage());
  }
  write(
    JSON.stringify(await registerDocuments(fileSystem, root, paths, { write: apply }), null, 2),
  );
};
