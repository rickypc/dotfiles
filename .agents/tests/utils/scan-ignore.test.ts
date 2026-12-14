import { describe, expect, test } from 'bun:test';
import {
  ignoredSkillDirectoryPrefixes,
  isIgnoredPath,
  isIgnoredSkillDirectory,
  keptSkillDirectoryNames,
  SCAN_IGNORE_SKILLS_ENV,
} from '../../utils/scan-ignore.js';

describe('ignoredSkillDirectoryPrefixes', () => {
  test('defaults to the generator namespace when no override is set', () => {
    expect(ignoredSkillDirectoryPrefixes({})).toEqual(['evolve-']);
  });

  test('an override replaces the default rather than extending it', () => {
    expect(ignoredSkillDirectoryPrefixes({ [SCAN_IGNORE_SKILLS_ENV]: 'experimental-' })).toEqual([
      'experimental-',
    ]);
  });

  test('an empty override leaves nothing ignored', () => {
    expect(ignoredSkillDirectoryPrefixes({ [SCAN_IGNORE_SKILLS_ENV]: '' })).toEqual([]);
  });

  test('trims each entry and drops the empty ones', () => {
    expect(
      ignoredSkillDirectoryPrefixes({ [SCAN_IGNORE_SKILLS_ENV]: ' pilot- , ,generated- ' }),
    ).toEqual(['pilot-', 'generated-']);
  });
});

describe('isIgnoredSkillDirectory', () => {
  test.each([
    ['evolve-heldout-probe-authoring', 'a generated skill in the default namespace'],
    ['evolve-', 'the prefix itself with nothing behind it'],
  ])('ignores %s (%s)', (name) => {
    expect(isIgnoredSkillDirectory(name, {})).toBe(true);
  });

  test.each([
    ['skill-manager', 'a hand-authored skill'],
    ['Evolve-upper', 'a differently cased name'],
    ['knowledgebase-evolve-', 'a name that ends with the prefix instead of starting it'],
  ])('keeps %s (%s)', (name) => {
    expect(isIgnoredSkillDirectory(name, {})).toBe(false);
  });

  test('an override removes the default namespace from the ignored set', () => {
    expect(
      isIgnoredSkillDirectory('evolve-local-llm-hardware-paragraph', {
        [SCAN_IGNORE_SKILLS_ENV]: 'experimental-',
      }),
    ).toBe(false);
  });
});

describe('keptSkillDirectoryNames', () => {
  const entries = [
    { name: 'skill-manager' },
    { name: 'evolve-local-llm-hardware-paragraph' },
    { name: 'knowledge-base' },
    { name: 'evolve-image-domain-bulk-download' },
  ];

  test('drops ignored directories and preserves the order of the rest', () => {
    expect(keptSkillDirectoryNames(entries, {})).toEqual(['skill-manager', 'knowledge-base']);
  });

  test('returns every directory when the override list is empty', () => {
    expect(keptSkillDirectoryNames(entries, { [SCAN_IGNORE_SKILLS_ENV]: '' })).toEqual(
      entries.map((entry) => entry.name),
    );
  });
});

describe('isIgnoredPath', () => {
  test('ignores the loom template namespace in every path form', () => {
    expect(isIgnoredPath('/agents/templates/loom/compress.md')).toBe(true);
    expect(isIgnoredPath('/agents/templates/loom')).toBe(true);
    expect(isIgnoredPath('templates/loom/compress.md')).toBe(true);
    expect(isIgnoredPath('./templates/loom/manifest.json')).toBe(true);
  });

  test('keeps every path outside the ignored namespace', () => {
    expect(isIgnoredPath('templates/other-loom/compress.md')).toBe(false);
    expect(isIgnoredPath('/agents/skills/skill-manager/SKILL.md')).toBe(false);
    expect(isIgnoredPath('/agents/corpus/loom/ledger.jsonl')).toBe(false);
  });

  test('accepts a custom prefix list', () => {
    expect(isIgnoredPath('/agents/plans/x/y.md', ['plans'])).toBe(true);
    expect(isIgnoredPath('/agents/plans', ['plans'])).toBe(true);
    expect(isIgnoredPath('/agents/plans-and-more/x.md', ['plans'])).toBe(false);
  });
});
