export interface CatalogEntry {
  readonly description: string;
  readonly name: string;
}
export interface ReaderRuntime {
  readonly hostPath: string;
  readonly instances: number;
  readonly kvPerToken: number;
  readonly providerPath: string;
  readonly runtimeEntry: string;
  readonly weightsBytes: number;
}
export interface TriggerBuildRequest {
  readonly answersDirectory: string;
  readonly catalog: readonly CatalogEntry[];
  readonly instructions: string;
  readonly outputPath: string;
  readonly queriesPath: string;
  readonly runtime: ReaderRuntime;
  readonly skill: string;
}
export interface TriggerQuery {
  readonly id: string;
  readonly query: string;
  readonly retired?: unknown;
  readonly should_trigger: boolean;
}
/** The catalog text the reader sees, one line per skill name and description. */
export const catalogDocument = (catalog: readonly CatalogEntry[]): string =>
  `Skill catalog:\n${catalog.map(({ description, name }) => `- ${name}: ${description}`).join('\n')}`;
/** The live queries of a trigger file; a retired query is kept in the file and never measured. */
export const parseQueries = (text: string): readonly TriggerQuery[] =>
  (JSON.parse(text) as { readonly queries: readonly TriggerQuery[] }).queries.filter(
    (entry) => entry.retired === undefined,
  );
/** One test per query: the reader picks one skill, and the built-in text assertion checks the pick. */
export const triggerConfig = (
  request: Omit<TriggerBuildRequest, 'outputPath' | 'queriesPath'>,
  queries: readonly TriggerQuery[],
) => ({
  // The ceiling only: the provider limiter owns admission and never needs a lower number.
  evaluateOptions: { maxConcurrency: request.runtime.instances },
  prompts: ['{{query}}'],
  providers: [
    {
      config: {
        hostPath: request.runtime.hostPath,
        instances: request.runtime.instances,
        kvPerToken: request.runtime.kvPerToken,
        runtimeEntry: request.runtime.runtimeEntry,
        weightsBytes: request.runtime.weightsBytes,
      },
      id: `file://${request.runtime.providerPath}`,
    },
  ],
  tests: queries.map((entry) => ({
    assert: [
      {
        type: entry.should_trigger ? 'contains' : 'not-contains',
        value: `"skill_name":"${request.skill}"`,
      },
    ],
    description: entry.id,
    vars: {
      answersPath: `${request.answersDirectory}/${entry.id}.answers.json`,
      bundle: {
        document: catalogDocument(request.catalog),
        instructions: request.instructions,
        names: request.catalog.map(({ name }) => name),
        prompts: [{ query: entry.query, query_id: entry.id, run: 1 }],
      },
      query: entry.query,
    },
  })),
});
