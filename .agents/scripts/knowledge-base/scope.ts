/**
 * knowledge-base/scope.ts - the project scope of a caller. A scope is named after the project root
 * path with slashes as dashes (`/Users/me/Github/app` is `Users-me-Github-app`), never after the
 * working directory alone. The project root is the nearest folder at or above the working directory
 * that holds `.git` or `package.json`; with neither, the working directory itself is the root.
 */
import { dirname } from 'node:path';
import type { FileSystem } from '../../utils/filesystem.js';

const PROJECT_MARKERS = ['.git', 'package.json'] as const;
export interface ProjectScope {
  readonly cwd: string;
  readonly projectRoot: string;
  readonly scope: string;
}
/**
 * Refuses a write whose scope is neither `shared` nor the project scope, and names the scope to use.
 * The folder `<name>` of a bare project name is never accepted: a scope is the whole root path.
 */
export const assertDestinationScope = (
  relativePath: string,
  allowed: ProjectScope,
  explicit: string | undefined,
): void => {
  const scope = relativePath.split('/')[0] ?? '';
  const project = explicit ?? allowed.scope;
  if (scope === 'shared' || scope === project) {
    return;
  }
  throw new Error(
    `KB scope "${scope}" is not the project scope "${project}" or "shared". `
      + `Run \`knowledge-base scope <kb-root>\` from the project folder and use its scope; `
      + `a scope is the project root path with dashes, not the folder name.`,
  );
};

const hasMarker = async (fileSystem: FileSystem, directory: string): Promise<boolean> => {
  const found = await Promise.all(
    PROJECT_MARKERS.map((marker) =>
      fileSystem.exists(`${directory.replace(/\/$/u, '')}/${marker}`),
    ),
  );
  return found.some(Boolean);
};

/** The nearest folder at or above `cwd` that holds a project marker, else `cwd`. */
export const projectRootOf = async (fileSystem: FileSystem, cwd: string): Promise<string> => {
  let directory = cwd;
  while (!(await hasMarker(fileSystem, directory))) {
    const parent = dirname(directory);
    if (parent === directory) {
      return cwd;
    }
    directory = parent;
  }
  return directory;
};

/** The scope folder name of an absolute path: slashes become dashes. */
export const scopeOfPath = (path: string): string => path.replace(/^\/+/u, '').replaceAll('/', '-');

export const projectScopeOfCwd = async (
  fileSystem: FileSystem,
  cwd: string,
): Promise<ProjectScope> => {
  const projectRoot = await projectRootOf(fileSystem, cwd);
  return { cwd, projectRoot, scope: scopeOfPath(projectRoot) };
};
