export interface ChatMessage {
  readonly content: string;
  readonly role: 'system' | 'user';
}

export type FetchFunction = (input: URL | RequestInfo, init?: RequestInit) => Promise<Response>;

type GpuEntry = { readonly requestAdapter: () => Promise<unknown> };

export interface LocalFile {
  readonly body: (start?: number, end?: number) => BodyInit;
  readonly size: number;
}

export interface ModelHandle {
  readonly dispose?: () => Promise<void> | void;
  readonly encodePrompt: (messages: readonly ChatMessage[]) => readonly number[];
  readonly generate: (
    messages: readonly ChatMessage[],
    options: { readonly maxNewTokens: number },
  ) => AsyncIterable<{ readonly text: string }>;
  readonly warmup: () => Promise<void>;
}

type ModelLoader = {
  readonly load: (
    repository: null,
    options: { readonly fetch: FetchFunction },
  ) => Promise<ModelHandle>;
};

export interface ReaderDependencies {
  readonly assignGlobals: (globals: object) => void;
  // Opens a client connection to a model host; the embedded path never calls it.
  readonly connectHost?: (socketPath: string) => Promise<ReaderHostClient>;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly exists: (path: string) => Promise<boolean>;
  readonly fetch: FetchFunction;
  readonly freeMemory: () => number;
  readonly hashFile: (path: string, algorithm: 'git-sha1' | 'sha256') => Promise<string>;
  readonly hashText: (text: string) => string;
  readonly home: string;
  readonly importSource: (source: string) => Promise<{ readonly Gemma4Mobile: ModelLoader }>;
  readonly importWebgpu: () => Promise<WebgpuModule>;
  readonly installNavigatorGpu: (gpu: GpuEntry) => void;
  readonly log: (message: string) => void;
  readonly mkdir: (path: string) => Promise<void>;
  readonly now: () => number;
  readonly openLocalFile: (path: string) => Promise<LocalFile | undefined>;
  readonly readText: (path: string) => Promise<string>;
  readonly readVendoredBundle: () => Promise<string>;
  readonly rename: (from: string, to: string) => Promise<void>;
  readonly symlink: (target: string, link: string) => Promise<void>;
  readonly writeBody: (path: string, body: Response) => Promise<void>;
  readonly writeText: (path: string, content: string) => Promise<void>;
}

export interface ReaderHostClient {
  readonly close: () => Promise<void>;
  readonly request: (frame: unknown) => Promise<unknown>;
}

export type WebgpuModule = {
  readonly create: (options: string[]) => GpuEntry;
  readonly globals: object;
};

export const EXIT_CODES = {
  answered: 0,
  failure: 1,
  integrity: 3,
  missingDependency: 4,
  noAdapter: 2,
  rejected: 6,
  tooLong: 5,
};

export class ReaderError extends Error {
  readonly exitCode: number;

  constructor(message: string, exitCode: number) {
    super(message);
    this.exitCode = exitCode;
  }
}
