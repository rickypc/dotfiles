/** Plain text is the default answer; the caller can still ask for `--format json`. */
export const withPlainDefault = (args: readonly string[]): readonly string[] =>
  args.some((argument) => argument === '--format' || argument.startsWith('--format='))
    ? args
    : ['--format', 'text', ...args];
