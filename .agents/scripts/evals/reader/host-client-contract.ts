/** The factory that connects one host, injected into the provider by the engine or a test. */
export type HostConnector = (hostPath: string) => Promise<ReaderHostClient>;

/** One answer the host returns: the rows, the raw rows, and the identity the ledger pins. */
export interface ReaderHostAnswer {
  readonly context: { readonly capacity: number; readonly needed: number };
  readonly generationMs: number;
  readonly lines: readonly string[];
  readonly loadMs: number;
  readonly provenance: {
    readonly bundleSha256: string;
    readonly modelRevision: string;
    readonly readerVersion: string;
  };
  readonly rawLines: readonly string[];
  readonly timings: readonly { readonly firstTokenMs: number; readonly totalMs: number }[];
  readonly warmupMs: number;
}

/** The client the provider holds for one host: request, close, and nothing else. */
export interface ReaderHostClient {
  readonly close: () => Promise<void>;
  readonly request: (request: ReaderHostRequest) => Promise<ReaderHostAnswer | ReaderHostFailure>;
}

/** The failure a host reports instead of answering. */
export interface ReaderHostFailure {
  readonly error: { readonly message: string; readonly reason: string };
}

/**
 * scripts/evals/reader/host-client-contract.ts - the contract the reader provider calls.
 *
 * The reader provider answers one prompt at a time through a model host, and it must be testable
 * without a socket. This module is that seam: the request and answer shapes the host speaks, and
 * the client contract the provider depends on. The transport that implements it - the Unix socket
 * client in host-connection.ts - stays where it is, so this file changes nothing at runtime.
 */

/** One request the provider sends to the host: a probe bundle and its answers path. */
export interface ReaderHostRequest {
  readonly answersPath: string;
  readonly bundle: unknown;
  readonly rawRepliesPath?: string;
}

/** The GPU identity line the host answers carry, so a run's stderr keeps its evidence. */
export const hostIdentityLine = (answer: ReaderHostAnswer): string =>
  `GPU ready; context ${answer.context.needed}/${answer.context.capacity} tokens; `
  + `answered ${answer.lines.length} probes from ${answer.timings.length} queries; `
  + `load ${(answer.loadMs / 1000).toFixed(3)} s, warmup ${(answer.warmupMs / 1000).toFixed(3)} s, `
  + `total ${((answer.loadMs + answer.warmupMs + answer.generationMs) / 1000).toFixed(3)} s; `
  + `model revision ${answer.provenance.modelRevision}; `
  + `runtime bundle ${answer.provenance.bundleSha256}`;

/** Narrows an unknown frame to a host failure, so the provider branches on the shape it received. */
export const isHostFailure = (
  frame: ReaderHostAnswer | ReaderHostFailure,
): frame is ReaderHostFailure => 'error' in frame;
