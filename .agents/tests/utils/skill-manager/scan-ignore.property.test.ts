import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  ignoredSkillDirectoryPrefixes,
  isIgnoredSkillDirectory,
  keptSkillDirectoryNames,
  SCAN_IGNORE_SKILLS_ENV,
} from '../../../utils/skill-manager/scan-ignore.js';

const names = fc.array(fc.string().map((name) => ({ name })));
const environment = fc.oneof(
  fc.constant({}),
  fc
    .array(fc.stringMatching(/^[a-z-]{0,5}$/u))
    .map((prefixes) => ({ [SCAN_IGNORE_SKILLS_ENV]: prefixes.join(',') })),
);

describe('scan-ignore properties', () => {
  test.each([
    {
      check: (entries: { name: string }[], env: Record<string, string>) =>
        expect(keptSkillDirectoryNames(entries, env)).toEqual(
          entries.map((entry) => entry.name).filter((name) => !isIgnoredSkillDirectory(name, env)),
        ),
      name: 'kept names are the non-ignored names in input order',
    },
    {
      check: (entries: { name: string }[], env: Record<string, string>) => {
        const once = keptSkillDirectoryNames(entries, env);
        expect(
          keptSkillDirectoryNames(
            once.map((name) => ({ name })),
            env,
          ),
        ).toEqual(once);
      },
      name: 'filtering is idempotent',
    },
    {
      check: (_entries: { name: string }[], env: Record<string, string>) =>
        expect(ignoredSkillDirectoryPrefixes(env).every((prefix) => prefix !== '')).toBe(true),
      name: 'no prefix is blank',
    },
  ])('$name', async ({ check }) => {
    await fc.assert(fc.property(names, environment, (entries, env) => check(entries, env)));
  });
});
