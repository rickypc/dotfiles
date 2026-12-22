import type { CommandDeclaration } from '../../utils/cli/declaration.js';
import { runMain } from '../../utils/cli/index.js';
import { type FileSystem, nodeFileSystem, readText } from '../../utils/filesystem.js';
import {
  attemptOf,
  MAX_THROWAWAY_ATTEMPTS,
  missingThrowawayParts,
} from '../../utils/skill-manager/throwaway-check.js';
export interface ThrowawayReceipt {
  readonly attempt: number;
  readonly attemptsLeft: number;
  readonly path: string;
}
export const createCommand = (
  fileSystem: FileSystem = nodeFileSystem,
): CommandDeclaration<ThrowawayReceipt> => ({
  arity: [1, 1],
  positionals: '<script-path>',
  renderText: (receipt) => JSON.stringify(receipt),
  run: async ({ positionals }) => {
    const path = positionals[0] ?? '';
    const source = await readText(fileSystem, path);
    const missing = missingThrowawayParts(source);
    if (missing.length > 0) {
      throw new Error(`The throwaway script is missing: ${missing.join('; ')}.`);
    }
    const attempt = attemptOf(source);
    return { attempt, attemptsLeft: MAX_THROWAWAY_ATTEMPTS - attempt, path };
  },
  script: 'scripts/skill-manager/throwaway-check.ts',
  summary:
    'Checks that a throwaway script has the hypothesis header, attempt marker, result block, error list and run-log call before it runs.',
});
export const command = createCommand();
void runMain(command, import.meta.main);
