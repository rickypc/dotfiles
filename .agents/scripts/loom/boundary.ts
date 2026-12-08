/**
 * The loom rewrite boundary: one delegation protocol between the engine and its responder.
 *
 * The responder is the in-session model of the executing session, reached through a child that
 * session spawns. A repository script cannot spawn a model session by itself and must never wait
 * for one, so the boundary is two separate commands the executing agent drives: the engine writes
 * one bundle and prints the child prompt, the child the agent spawns reads that bundle and writes
 * one answer file, and a later engine command parses that file. Nothing here configures, reads, or
 * embeds a provider endpoint, a credential, a model identifier, or a vendor literal, because the
 * executing session already owns all three and this module only moves bytes between it and the
 * child.
 *
 * The two roles stay separate on purpose. The executing agent supplies the passage, the surrounding
 * context, and the final pick; the spawned child generates the candidates. A child never sees which
 * candidate the caller picked, and the picker never generates the candidates, so the filter is not
 * the thing being filtered.
 */

import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The bundle the engine writes and the spawned child reads. */
export interface BoundaryBundle {
  readonly answerPath: string;
  readonly bundlePath: string;
  readonly prompt: BoundaryPrompt;
}

/** One prompt handed to the boundary. The prompt carries everything the child needs. */
export interface BoundaryPrompt {
  /** The surrounding document context the in-session agent supplies with the passage. */
  readonly context: string;
  readonly passage: string;
  /** The exact reply shape the child must return. */
  readonly responseContract: string;
  /** The channel template asset verbatim; the template owns the method and the banned list. */
  readonly spec: string;
}

/** The bundle a spawned child reads. It is the prompt and nothing else. */
export const boundaryBundleFor = async (prompt: BoundaryPrompt): Promise<BoundaryBundle> => {
  const directory = await mkdtemp(join(tmpdir(), 'loom-boundary-'));
  const bundlePath = join(directory, 'bundle.json');
  const answerPath = join(directory, 'answer.txt');
  await writeFile(bundlePath, `${JSON.stringify(prompt)}\n`, 'utf8');
  return { answerPath, bundlePath, prompt };
};

/**
 * The prompt a child is handed, as the exact instruction the executing agent passes to the child it
 * spawns. The child reads only the bundle and returns only its answer, which is what keeps the
 * candidate generator blind to the caller's pick.
 */
export const boundaryChildPrompt = (bundle: BoundaryBundle): string =>
  [
    `Read ${bundle.bundlePath} and nothing else. You are the rewrite boundary its \`spec\` describes,`,
    'its `context` supplies the surrounding document, and its `responseContract` names the reply shape.',
    'Rewrite its `passage` into three labeled candidates, one per strategy the spec names, and write',
    `them to ${bundle.answerPath} as A, B, then C, with the candidate text after the label and no`,
    'other prose. The three candidates must be three different texts. Reply `done`.',
  ].join('\n');
