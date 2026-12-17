// Envelope reason strings shared by the reader exit codes.
export const READER_REASONS: Readonly<Record<number, string>> = {
  1: 'failure',
  2: 'no-adapter',
  3: 'integrity',
  4: 'missing-dependency',
  5: 'too-long',
  6: 'rejected',
};
