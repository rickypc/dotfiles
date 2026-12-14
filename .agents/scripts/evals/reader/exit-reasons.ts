// Envelope reason strings shared by the reader exit codes, and the failure-envelope probe callers
// use to recognize a no-adapter failure.
export const READER_REASONS: Readonly<Record<number, string>> = {
  1: 'failure',
  2: 'no-adapter',
  3: 'integrity',
  4: 'missing-dependency',
  5: 'too-long',
  6: 'rejected',
};

export const isNoAdapterFailure = (stdout: string): boolean => {
  try {
    const envelope = JSON.parse(stdout) as { readonly data?: { readonly reason?: unknown } | null };
    return envelope.data?.reason === 'no-adapter';
  } catch {
    return false;
  }
};
