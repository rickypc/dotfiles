import { describe, expect, test } from 'bun:test';

import {
  type BoundaryPrompt,
  boundaryAnswer,
  boundaryBundleFor,
  boundaryChildPrompt,
} from '../../../scripts/loom/boundary.js';

const prompt: BoundaryPrompt = {
  context: 'The surrounding document context.',
  passage: 'It is important to note that we must delve into the matter.',
  responseContract: 'Exactly three labeled candidates A, B, and C.',
  spec: '---\nchannel: deslop\nspec-version: v2\n---\n\n# Deslop\n',
};

describe('boundaryBundleFor', () => {
  test('writes one bundle whose path is under the operating system temp directory', async () => {
    const bundle = await boundaryBundleFor(prompt);
    expect(bundle.bundlePath.startsWith('/var/folders/')).toBe(true);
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

describe('boundaryAnswer', () => {
  /**
   * The boundary writes its own bundle, so a test drives it by reporting the handoff, writing the
   * answer to the path the boundary just reported, and reading what the boundary returns. The report
   * callback is the seam: it is where the executing session would spawn its child.
   */
  const runBoundary = async (
    answer: string,
  ): Promise<{ answerPath: string; reported: string[] }> => {
    const reported: string[] = [];
    let answerPath = '';
    await boundaryAnswer(prompt, (message) => {
      reported.push(message);
      const match = /^\[loom\] child reply file: (.+)$/mu.exec(message);
      if (match !== null) {
        answerPath = match[1] ?? '';
      }
    }).catch(() => undefined);
    if (answerPath !== '') {
      await Bun.write(answerPath, answer);
    }
    return { answerPath, reported };
  };

  test('reports the child prompt and the reply file before it reads the answer', async () => {
    const { reported } = await runBoundary('A: one\nB: two\nC: three\n');
    expect(reported.length).toBe(2);
    expect(reported[0]).toContain('loom-boundary-');
    expect(reported[1]).toContain('child reply file:');
  });

  test('reads the answer the spawned child wrote and retires its bundle', async () => {
    // Drive the full handoff: the report callback writes the answer the spawned child would write to
    // the path the boundary just reported, then the boundary reads it back and retires the directory.
    let answerPath = '';
    const raw = await boundaryAnswer(prompt, (message) => {
      const match = /^\[loom\] child reply file: (.+)$/mu.exec(message);
      if (match !== null) {
        answerPath = match[1] ?? '';
        void Bun.write(answerPath, 'A: first\nB: second\nC: third\n');
      }
    });
    expect(raw).toBe('A: first\nB: second\nC: third\n');
    expect(await Bun.file(answerPath).exists()).toBe(false);
  });
});
