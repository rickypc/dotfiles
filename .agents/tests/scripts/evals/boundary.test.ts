import { describe, expect, test } from 'bun:test';
import { tmpdir } from 'node:os';

import {
  type BoundaryPrompt,
  boundaryBundleFor,
  boundaryChildPrompt,
} from '../../../scripts/evals/boundary.js';

const prompt: BoundaryPrompt = {
  context: 'The surrounding document context.',
  passage: 'It is important to note that we must delve into the matter.',
  responseContract: 'Exactly three labeled candidates A, B, and C.',
  spec: '---\nchannel: deslop\nspec-version: v2\n---\n\n# Deslop\n',
};

describe('boundaryBundleFor', () => {
  test('writes one bundle whose path is under the operating system temp directory', async () => {
    const bundle = await boundaryBundleFor(prompt);
    expect(bundle.bundlePath.startsWith(tmpdir())).toBe(true);
    expect(bundle.answerPath).toBe(bundle.bundlePath.replace('bundle.json', 'answer.txt'));
    const written = JSON.parse(await Bun.file(bundle.bundlePath).text()) as BoundaryPrompt;
    expect(written).toEqual(prompt);
  });

  test('gives two bundles two different directories so two runs never share one answer', async () => {
    const first = await boundaryBundleFor(prompt);
    const second = await boundaryBundleFor(prompt);
    expect(first.bundlePath).not.toBe(second.bundlePath);
    expect(first.answerPath).not.toBe(second.answerPath);
  });
});

// biome-ignore lint/security/noSecrets: a file name, not a credential
describe('boundaryChildPrompt', () => {
  test('names the bundle file, the child reply file, and the three labeled candidates', async () => {
    const bundle = await boundaryBundleFor(prompt);
    const childPrompt = boundaryChildPrompt(bundle);
    expect(childPrompt).toContain(bundle.bundlePath);
    expect(childPrompt).toContain(bundle.answerPath);
    expect(childPrompt).toContain('A, B, then C');
    expect(childPrompt.replaceAll('\n', ' ')).toContain('three different texts');
    expect(childPrompt).toContain('`context`');
    expect(childPrompt).toContain('`responseContract`');
    expect(childPrompt.split('\n').length).toBeGreaterThan(3);
  });
});
