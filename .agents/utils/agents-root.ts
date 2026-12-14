import path from 'node:path';

export const AGENTS_ROOT_FLAG = '--agents-root';

// The agents root is the parent of the `scripts` folder, however deep a family folder nests.

type ListDirectory = (
  directory: string,
) => Promise<readonly { readonly isDirectory: boolean; readonly name: string }[]>;

export const agentsRootOf = (scriptDirectory: string): string => {
  const parts = scriptDirectory.split(path.sep);
  const index = parts.lastIndexOf('scripts');
  if (index <= 0) {
    throw new Error(`Not inside an agents scripts folder: ${scriptDirectory}`);
  }
  return parts.slice(0, index).join(path.sep) || path.sep;
};

const rootProblem = async (root: string, listDirectory: ListDirectory): Promise<string> => {
  if (!path.isAbsolute(root) || root.split(/[\\/]/u).includes('..')) {
    return 'an absolute path without ".." segments';
  }
  const items = await listDirectory(root).catch(() => undefined);
  if (items === undefined) {
    return 'an existing directory';
  }
  return items.some((item) => item.isDirectory && ['corpus', 'skills'].includes(item.name))
    ? ''
    : 'a directory that contains a skills or corpus directory';
};

// Splits `--agents-root <path>` off the arguments and validates the path before any work starts.
export const splitAgentsRoot = async (
  args: readonly string[],
  listDirectory: ListDirectory,
): Promise<{ readonly rest: readonly string[]; readonly root?: string }> => {
  const index = args.indexOf(AGENTS_ROOT_FLAG);
  if (index === -1) {
    return { rest: args };
  }
  const root = args[index + 1] ?? '';
  const problem = await rootProblem(root, listDirectory);
  if (problem !== '') {
    throw new Error(`${AGENTS_ROOT_FLAG} must be ${problem}: got "${root}".`);
  }
  const rest = args.filter((_arg, position) => position !== index && position !== index + 1);
  return { rest, root };
};
