import type { HostDispatch } from './gate/host-dispatch.js';
import type { ReaderRuntime } from './trigger.js';
export interface LaneDependencies {
  readonly capacity: number;
  readonly dispatch: <Value>(
    request: HostDispatch<Value>,
  ) => Promise<{ readonly hostFailed: boolean; readonly value: Value | undefined }>;
  readonly instances: () => Promise<number>;
  readonly makeTempDir: () => Promise<string>;
  readonly providerPath: string;
  readonly runPromptfoo: (configPath: string) => Promise<LanePromptfooResult>;
  readonly runtimeEntry: string;
  readonly sizing: { readonly kvPerToken: number; readonly weightsBytes: number };
  readonly spawnHost: HostDispatch<unknown>['spawn'];
  readonly toolsRoot: string;
}
export interface LanePromptfooResult {
  readonly exitCode: number;
  readonly resultsPath: string;
}
export interface LaneReceipt {
  readonly configPath: string;
  readonly exitCode: number;
  readonly instances: number;
  readonly outcome: 'failed' | 'passed';
  readonly resultsPath: string;
}
export interface LaneRequest {
  /** Writes the promptfoo config for this run and returns its path. */
  readonly build: (runtime: ReaderRuntime, answersDirectory: string) => Promise<string>;
}
/** Starts one reader host, runs promptfoo against it, and always stops the host afterwards. */
export const runReaderLane = async (
  request: LaneRequest,
  dependencies: LaneDependencies,
): Promise<LaneReceipt> => {
  const tempDirectory = await dependencies.makeTempDir();
  const socketPath = `${tempDirectory}/reader-host.sock`;
  const instances = await dependencies.instances();
  const runtime: ReaderRuntime = {
    hostPath: socketPath,
    instances,
    kvPerToken: dependencies.sizing.kvPerToken,
    providerPath: dependencies.providerPath,
    runtimeEntry: dependencies.runtimeEntry,
    weightsBytes: dependencies.sizing.weightsBytes,
  };
  const configPath = await request.build(runtime, tempDirectory);
  const dispatched = await dependencies.dispatch({
    body: () => dependencies.runPromptfoo(configPath),
    capacity: dependencies.capacity,
    command: 'bun',
    instances,
    socketPath,
    spawn: dependencies.spawnHost,
    toolsRoot: dependencies.toolsRoot,
  });
  if (dispatched.hostFailed || dispatched.value === undefined) {
    throw new Error('The reader host did not start; nothing was measured.');
  }
  return {
    configPath,
    exitCode: dispatched.value.exitCode,
    instances,
    outcome: dispatched.value.exitCode === 0 ? 'passed' : 'failed',
    resultsPath: dispatched.value.resultsPath,
  };
};
