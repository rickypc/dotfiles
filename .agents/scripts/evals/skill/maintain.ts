import type { FileSystem } from '../../../utils/filesystem.js';
import { balanceSets } from '../../../utils/skill-manager/balance.js';
import { draftComprehensionSet } from '../../../utils/skill-manager/comprehension.js';
import { registerDocuments } from '../../../utils/skill-manager/register.js';
import { corpusPathFor, corpusRelativeForRecorded } from '../../evals/corpus.js';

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

const DOCUMENT = /^skills\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(?:SKILL\.md|references\/[^/]+\.md)$/u;

const keyFor = (documentPath: string): string =>
  documentPath.endsWith('/SKILL.md')
    ? 'SKILL'
    : `references-${documentPath.split('/').at(-1)?.replace(/\.md$/u, '')}`;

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

const setPathFor = (documentPath: string, central: boolean): string => {
  const skill = DOCUMENT.exec(documentPath)?.[1] ?? '';
  return central
    ? `evals/skills/${skill}/comprehension/${keyFor(documentPath)}.json`
    : `skills/${skill}/evals/comprehension/${keyFor(documentPath)}.json`;
};

export const runComprehension = async (
  args: readonly string[],
  write: Writer,
  fileSystem: FileSystem,
  usage: () => string,
): Promise<void> => {
  const { paths, root, write: apply } = split(args, usage);
  const documentPath = paths[0] ?? '';
  if (paths.length !== 1 || DOCUMENT.test(documentPath) === false) {
    throw new Error(usage());
  }
  const setPath = setPathFor(
    documentPath,
    await fileSystem.exists(
      corpusPathFor(root, 'skills', DOCUMENT.exec(documentPath)?.[1] ?? '', 'manifest.json'),
    ),
  );
  const documentText = await fileSystem.readFile(`${root}/${documentPath}`, 'utf8');
  const draft = draftComprehensionSet({
    documentPath,
    documentText: String(documentText),
    setPath,
  });
  const exists = await fileSystem.exists(`${root}/${corpusRelativeForRecorded(setPath)}`);
  if (exists) {
    throw new Error(`A comprehension set already exists; keeping it: ${setPath}`);
  }
  if (apply) {
    await fileSystem.mkdir(
      `${root}/${corpusRelativeForRecorded(setPath).split('/').slice(0, -1).join('/')}`,
      {
        recursive: true,
      },
    );
    await fileSystem.writeFile(`${root}/${corpusRelativeForRecorded(setPath)}`, draft.text, 'utf8');
  }
  write(
    JSON.stringify(
      {
        documentPath,
        probeCount: draft.probeCount,
        setPath,
        skillName: draft.skillName,
        status: apply ? 'written' : 'drafted',
      },
      null,
      2,
    ),
  );
};
