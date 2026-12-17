import { expect, mock, test } from 'bun:test';
import {
  assertDestinationScope,
  projectRootOf,
  projectScopeOfCwd,
  scopeOfPath,
} from '../../../scripts/knowledge-base/scope.js';
import type { FileSystem } from '../../../utils/filesystem.js';
import { runKnowledgeBase as run } from '../../helper/knowledge-base.js';

const markersAt = (...directories: readonly string[]): FileSystem =>
  ({
    exists: async (path: string) =>
      directories.some(
        (directory) => path === `${directory}/.git` || path === `${directory}/package.json`,
      ) || path === '/kb/Users-me-Github-app',
    mkdir: async () => undefined,
    readFile: async () => '',
    rm: async () => undefined,
    writeFile: async () => undefined,
  }) as unknown as FileSystem;
const project = {
  cwd: '/Users/me/Github/app/src',
  projectRoot: '/Users/me/Github/app',
  scope: 'Users-me-Github-app',
};

test('scopeOfPath turns an absolute path into its dashed scope name', () => {
  expect(scopeOfPath('/Users/example/.agents')).toBe('Users-example-.agents');
});
test('projectRootOf walks up to the nearest folder with .git or package.json', async () => {
  const fileSystem = markersAt('/Users/me/Github/app');
  expect(await projectRootOf(fileSystem, '/Users/me/Github/app/src/deep')).toBe(
    '/Users/me/Github/app',
  );
  expect(await projectRootOf(fileSystem, '/Users/me/Github/app/')).toBe('/Users/me/Github/app/');
});
test('projectRootOf falls back to the working directory when no marker exists', async () => {
  expect(await projectRootOf(markersAt(), '/Users/me/notes')).toBe('/Users/me/notes');
});
test('projectScopeOfCwd names the scope after the project root, not the working directory', async () => {
  expect(
    await projectScopeOfCwd(markersAt('/Users/me/Github/app'), '/Users/me/Github/app/src'),
  ).toEqual(project);
});
test('assertDestinationScope accepts shared, the project scope and an explicit scope', () => {
  expect(() => assertDestinationScope('shared/team/a.md', project, undefined)).not.toThrow();
  expect(() =>
    assertDestinationScope('Users-me-Github-app/x/a.md', project, undefined),
  ).not.toThrow();
  expect(() => assertDestinationScope('other/x/a.md', project, 'other')).not.toThrow();
});
test('assertDestinationScope refuses a folder-name scope and names the right one', () => {
  expect(() => assertDestinationScope('app/x/a.md', project, undefined)).toThrow(
    'KB scope "app" is not the project scope "Users-me-Github-app" or "shared"',
  );
});
test('the scope verb prints the project scope and whether its folder exists', async () => {
  const write = mock();
  await run(
    ['scope', '/kb'],
    write,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    markersAt('/Users/me/Github/app'),
    () => '/Users/me/Github/app/src',
  );
  expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toEqual({
    ...project,
    exists: true,
    kbRoot: '/kb',
  });
});
test('capture refuses a scope that is neither shared nor the project scope', async () => {
  const failure = await run(
    ['capture', '/kb', 'app/x/a.md', '{"type":"note"}', 'body', 'evidence'],
    mock(),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    markersAt('/Users/me/Github/app'),
    () => '/Users/me/Github/app/src',
  ).catch((error: unknown) => error);
  expect(String(failure)).toContain(
    'KB scope "app" is not the project scope "Users-me-Github-app"',
  );
});
test('reconcile refuses an operation whose scope is not the project scope', async () => {
  const plan = {
    canonicalPath: 'app/x/a.md',
    operations: [
      { body: 'b', disposition: 'new-primary', evidence: 'e', relativePath: 'app/x/a.md' },
    ],
  };
  const fileSystem = {
    ...markersAt('/Users/me/Github/app'),
    readFile: async () => JSON.stringify(plan),
  } as unknown as FileSystem;
  const failure = await run(
    ['reconcile', '/kb', '/tmp/plan.json'],
    mock(),
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    fileSystem,
    () => '/Users/me/Github/app/src',
  ).catch((error: unknown) => error);
  expect(String(failure)).toContain('KB scope "app" is not the project scope');
});
test('search uses --project over the discovered scope', async () => {
  const write = mock();
  const search = mock(async () => []);
  await run(
    ['search', '/kb', 'q', '--project', 'Users-me-x'],
    write,
    undefined,
    search,
    undefined,
    undefined,
    undefined,
    undefined,
    markersAt(),
    () => '/anywhere',
  );
  expect(String(write.mock.calls[0]?.[0])).toContain('scopes: Users-me-x, shared');
});
