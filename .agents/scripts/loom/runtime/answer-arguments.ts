import path from 'node:path';

import type { PreflightSpec } from './preflight.js';

export interface AnswerArguments {
  readonly answersPath: string;
  readonly bundlePath: string;
  readonly host?: string;
  readonly preflight?: PreflightSpec;
  readonly rawRepliesPath?: string;
}

const FLAGS = [
  '--host',
  '--raw-replies',
  '--preflight-document',
  '--preflight-set',
  '--preflight-ratchet',
];
const ABSOLUTE = ['--host', '--raw-replies', '--preflight-set', '--preflight-ratchet'];

const specOf = (flags: ReadonlyMap<string, string>): PreflightSpec | undefined => {
  const document = flags.get('--preflight-document');
  const ratchetPath = flags.get('--preflight-ratchet');
  const setPath = flags.get('--preflight-set');
  return document === undefined
    ? undefined
    : {
        document,
        ...(ratchetPath === undefined ? {} : { ratchetPath }),
        ...(setPath === undefined ? {} : { setPath }),
      };
};

// Leading \`--flag value\` pairs, each at most once, then the bundle and answers paths; undefined
// means the arguments do not fit that shape and the caller reports the usage text.
export const parseAnswerArguments = (args: readonly string[]): AnswerArguments | undefined => {
  const flags = new Map<string, string>();
  let cursor = 0;
  while (FLAGS.includes(args[cursor] ?? '') && !flags.has(args[cursor] as string)) {
    flags.set(args[cursor] as string, args[cursor + 1] ?? '');
    cursor += 2;
  }
  const positionals = args.slice(cursor);
  const preflight = specOf(flags);
  const orphan =
    preflight === undefined && (flags.has('--preflight-set') || flags.has('--preflight-ratchet'));
  const paths = [...positionals, ...ABSOLUTE.flatMap((flag) => flags.get(flag) ?? [])];
  if (positionals.length !== 2 || orphan || !paths.every((value) => path.isAbsolute(value))) {
    return undefined;
  }
  return {
    answersPath: positionals[1] as string,
    bundlePath: positionals[0] as string,
    ...(preflight === undefined ? {} : { preflight }),
    host: flags.get('--host'),
    rawRepliesPath: flags.get('--raw-replies'),
  };
};
