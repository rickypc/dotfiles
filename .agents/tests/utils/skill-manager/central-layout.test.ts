import { afterAll, beforeAll, expect, mock, test } from 'bun:test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as realOs from 'node:os';
import { join } from 'node:path';
import { nodeFileSystem } from '../../../utils/filesystem.js';

const SOURCE_ROOT = join(import.meta.dir, '..', '..', '..');
const SKILL = 'biome-checker';
let temporary = '';
let agentsRoot = '';
mock.module('node:os', () => ({
  ...realOs,
  homedir: () => join(temporary, 'home'),
}));
const { skillEvaluationPathsFor } = await import('../../../utils/skill-manager/index.js');
const { validateSkillEvaluations } = await import('../../../utils/skill-manager/index.js');

const copyIntoRoot = async (relative: string): Promise<void> => {
  await mkdir(join(agentsRoot, relative, '..'), { recursive: true });
  await cp(join(SOURCE_ROOT, relative), join(agentsRoot, relative), { recursive: true });
};
beforeAll(async () => {
  temporary = await mkdtemp(join(realOs.tmpdir(), 'central-layout-'));
  agentsRoot = join(temporary, 'home', '.agents');
  await copyIntoRoot(`skills/${SKILL}`);
  await copyIntoRoot(`corpus/skills/${SKILL}`);
  await copyIntoRoot('corpus/rubric.md');
});
afterAll(async () => {
  await rm(temporary, { force: true, recursive: true });
});
const skillPath = (): string => join(agentsRoot, 'skills', SKILL);
test('lists the comprehension sets of a skill from its corpus folder', async () => {
  const paths = await skillEvaluationPathsFor(nodeFileSystem, skillPath());
  expect(paths.central).toBe(true);
  expect(paths.comprehensionSets.map((set) => set.subject)).toContain(`${SKILL}--SKILL`);
});
test('validates a skill laid out in the central corpus', async () => {
  expect(await validateSkillEvaluations(nodeFileSystem, skillPath())).toBe(1);
});
test('accepts a skill whose structural case file is empty', async () => {
  const casesPath = join(agentsRoot, 'corpus', 'skills', SKILL, 'cases.jsonl');
  const original = await readFile(casesPath, 'utf8');
  await writeFile(casesPath, '');
  try {
    expect(await validateSkillEvaluations(nodeFileSystem, skillPath())).toBe(1);
  } finally {
    await writeFile(casesPath, original);
  }
});
test('refuses a skill whose rubric is blank', async () => {
  const rubricPath = join(agentsRoot, 'corpus', 'rubric.md');
  const original = await readFile(rubricPath, 'utf8');
  await writeFile(rubricPath, '\n');
  try {
    expect(validateSkillEvaluations(nodeFileSystem, skillPath())).rejects.toThrow(
      'missing a nonblank evaluation rubric',
    );
  } finally {
    await writeFile(rubricPath, original);
  }
});
test('refuses a comprehension set with no target', async () => {
  const setPath = join(agentsRoot, 'corpus', 'skills', SKILL, 'comprehension', 'SKILL.json');
  const original = await readFile(setPath, 'utf8');
  const parsed = JSON.parse(original) as Record<string, unknown>;
  parsed.target = undefined;
  await writeFile(setPath, JSON.stringify(parsed));
  try {
    expect(skillEvaluationPathsFor(nodeFileSystem, skillPath())).rejects.toThrow('has no target');
  } finally {
    await writeFile(setPath, original);
  }
});
test('refuses a comprehension set whose target leaves the agents root', async () => {
  const setPath = join(agentsRoot, 'corpus', 'skills', SKILL, 'comprehension', 'SKILL.json');
  const original = await readFile(setPath, 'utf8');
  const parsed = JSON.parse(original) as Record<string, unknown>;
  parsed.target = '../../../../../../outside.md';
  await writeFile(setPath, JSON.stringify(parsed));
  try {
    expect(skillEvaluationPathsFor(nodeFileSystem, skillPath())).rejects.toThrow(
      'escapes the agents root',
    );
  } finally {
    await writeFile(setPath, original);
  }
});
