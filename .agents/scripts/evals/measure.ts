/**
 * The `measure` verb: run the selected lanes over one or more documents and report.
 *
 * `measure` never writes a file and never calls the model. It is the read-only lane of the engine
 * and the verb the lint lane and a corpus audit both call.
 */

import * as nodePath from 'node:path';
import type { CommandBody } from '../../utils/cli/declaration.js';
import { CliError } from '../../utils/cli/errors.js';
import { selectedLanes } from '../../utils/cli/lanes.js';
import { optionSet } from '../../utils/cli/options.js';
import {
  escalationsOf,
  findingsOf,
  LANE_DECLARATIONS,
  laneIds,
  measureDocument,
} from './lane-engine.js';

/** The switches every lane-running verb composes from the shared standard catalog. */
const LANE_SWITCHES = optionSet(['all', 'check', 'lane']);

export interface MeasureDependencies {
  readonly readText: (path: string) => Promise<string>;
}

export interface MeasureRow {
  readonly escalations: readonly string[];
  readonly findings: readonly string[];
  readonly path: string;
}

export const renderMeasure = (rows: readonly MeasureRow[]): string =>
  rows.length === 0
    ? 'No document was measured.'
    : rows
        .map((row) => {
          const lines = [`${row.path}: ${row.findings.length} finding(s)`];
          lines.push(...row.findings.map((finding) => `  finding ${finding}`));
          lines.push(...row.escalations.map((entry) => `  needs ${entry}`));
          if (row.findings.length === 0 && row.escalations.length === 0) {
            return [`${row.path}: clean`].join('\n');
          }
          return lines.join('\n');
        })
        .join('\n');

const resolvePath = (agentsRoot: string | undefined, target: string): string =>
  nodePath.isAbsolute(target) ? target : nodePath.join(agentsRoot ?? process.cwd(), target);

export const measureBody = (
  dependencies: MeasureDependencies,
): CommandBody<readonly MeasureRow[]> => ({
  arity: [1, Number.POSITIVE_INFINITY],
  lanes: LANE_DECLARATIONS,
  options: { ...LANE_SWITCHES },
  positionals: '<document-path>...',
  renderText: renderMeasure,
  run: async (input) => {
    const ids = laneIds(selectedLanes(input.values, LANE_DECLARATIONS));
    const rows: MeasureRow[] = [];
    for (const target of input.positionals) {
      const path = resolvePath(input.agentsRoot, target);
      const text = await dependencies.readText(path);
      const measurement = measureDocument(text, ids);
      rows.push({
        escalations: escalationsOf(measurement),
        findings: findingsOf(measurement),
        path,
      });
    }
    const dirty = rows.filter((row) => row.findings.length > 0);
    if (input.values.check === true && dirty.length > 0) {
      throw new CliError(`${dirty.length} document(s) carry findings.`, 1, rows);
    }
    return rows;
  },
  summary: 'Run the selected lanes over each document and report every finding.',
});
