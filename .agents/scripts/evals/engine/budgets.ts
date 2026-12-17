/**
 * The size budgets every instruction document is held to.
 *
 * One table owns each number so the reader preflight, the token gate, and the loom lanes cannot
 * disagree about a limit.
 */

/** The line budget every instruction document stays inside. */
export const DOCUMENT_LINE_LIMIT = 1000;
