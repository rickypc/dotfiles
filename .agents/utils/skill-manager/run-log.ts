import type { FileSystem } from '../filesystem.js';
/** Folder under the agents root that holds the runtime's own side-effect state. */
export const RUN_LOG_FOLDER = '.knowledge-base';
/** File name of the throwaway-script run log inside {@link RUN_LOG_FOLDER}. */
export const RUN_LOG_FILE = 'throwaway-runs.log';
/** A run line never grows past this many bytes, so the log stays small. */
export const RUN_LOG_MAX_LINE_BYTES = 200;
/** The log keeps only this many of the newest lines, so it never grows without bound. */
export const RUN_LOG_MAX_LINES = 500;
const encoder = new TextEncoder();
const byteLength = (text: string): number => encoder.encode(text).length;
/**
 * One line of at most {@link RUN_LOG_MAX_LINE_BYTES} bytes: whitespace runs, tabs and newlines
 * become single spaces, and the cut never splits a multi-byte character.
 */
export const fitRunLine = (line: string): string => {
  let fitted = '';
  let used = 0;
  for (const character of line.replace(/\s+/gu, ' ').trim()) {
    const size = byteLength(character);
    if (used + size > RUN_LOG_MAX_LINE_BYTES) {
      break;
    }
    fitted += character;
    used += size;
  }
  return fitted;
};
/** The newest {@link RUN_LOG_MAX_LINES} non-empty lines of the log text, oldest first. */
export const newestRunLines = (text: string): readonly string[] =>
  text
    .split('\n')
    .filter((line) => line !== '')
    .slice(-RUN_LOG_MAX_LINES);
/** The folder that holds the run log for one agents root. */
export const runLogFolder = (agentsRoot: string): string => `${agentsRoot}/${RUN_LOG_FOLDER}`;
/** The run log file for one agents root. */
export const runLogPath = (agentsRoot: string): string =>
  `${runLogFolder(agentsRoot)}/${RUN_LOG_FILE}`;
/**
 * Appends one fitted line to the run log, creates the file and its folder when absent, and trims
 * the log to its newest lines. A line that is empty after fitting is not written.
 */
export const appendRunLog = async (
  fileSystem: FileSystem,
  agentsRoot: string,
  line: string,
): Promise<void> => {
  const fitted = fitRunLine(line);
  if (fitted === '') {
    return;
  }
  const path = runLogPath(agentsRoot);
  const existing = (await fileSystem.exists(path)) ? await fileSystem.readFile(path, 'utf8') : '';
  const lines = newestRunLines(`${existing}\n${fitted}`);
  await fileSystem.mkdir(runLogFolder(agentsRoot), { recursive: true });
  await fileSystem.writeFile(path, `${lines.join('\n')}\n`, 'utf8');
};
