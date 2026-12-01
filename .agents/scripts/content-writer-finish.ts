/**
 * content-writer-finish.ts - the owned closeout checks for one content edit.
 *
 * Every content edit finishes here before the result is returned. Three checks run in order: the
 * read-only prose-cue scanner, the deterministic reflow transform, and the hidden-character
 * sanitizer. The reflow call runs in its default over-limit mode; the band refill flag is never
 * passed, because a repository can be owner-frozen against band refill and that corpus must stay
 * byte-identical. The sanitizer runs as its dry-run preview, so the return value carries every
 * hidden character it would strip and the caller decides whether to apply it.
 *
 * Usage: bun <agents-root>/scripts/content-writer-finish.ts <path>... [--format json|text]
 * Reads only; no check in this script writes to any edited path.
 */

import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { agentsRootOf } from '../utils/agents-root.js';
import type { CommandDeclaration } from '../utils/cli/declaration.js';
import { CliError } from '../utils/cli/errors.js';
import { runMain } from '../utils/cli/index.js';

export interface FinishCheck {
  readonly detail: string;
  readonly name: 'reflow' | 'sanitize' | 'prose-cues';
  readonly status: 'blocked' | 'failed' | 'passed' | 'skipped';
}

export interface FinishReport {
  readonly checked: readonly string[];
  readonly checks: readonly FinishCheck[];
  readonly exitCode: number;
}

interface StepResult {
  readonly diagnostics: readonly string[];
  readonly ok: boolean;
}

const FINISH_SCRIPT = 'scripts/content-writer-finish.ts';

// The sanitizer walks one directory at a time, so the finish step hands it each parent directory
// of the edited paths, deduplicated in the order those paths arrived.
const directoriesOf = (targets: readonly string[]): string[] => [
  ...new Set(targets.map((target) => dirname(resolve(target)))),
];

const exists = (target: string): boolean => {
  const probe = spawnSync('test', ['-e', target], { stdio: 'ignore' });
  return probe.status === 0;
};

export const FINISH_SCRIPTS: readonly string[] = [
  'scripts/prose-cues.ts',
  'scripts/reflow.ts',
  'scripts/sanitize-hidden.ts',
];

const step = (script: string, args: readonly string[], agentsRoot: string): StepResult => {
  const run = spawnSync('bun', [resolve(agentsRoot, script), ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  const stdout = run.stdout ?? '';
  const diagnostics: string[] = [];
  let ok = false;
  let parsed: { ok?: boolean; diagnostics?: readonly string[] } | undefined;
  try {
    parsed = JSON.parse(stdout) as { ok?: boolean; diagnostics?: readonly string[] };
  } catch {
    diagnostics.push(`${script} did not return a JSON envelope.`);
  }
  if (parsed) {
    ok = parsed.ok === true;
    diagnostics.push(...(parsed.diagnostics ?? []));
  }
  if (run.status !== null && run.status !== 0) {
    ok = false;
    diagnostics.push(`${script} exited ${run.status}.`);
  }
  return { diagnostics, ok };
};

export const finishContentEdit = (targets: readonly string[], agentsRoot: string): FinishReport => {
  const checked: string[] = [];
  const checks: FinishCheck[] = [];
  for (const target of targets) {
    if (!exists(target)) {
      throw new CliError(`Finish target does not exist: ${target}`);
    }
    checked.push(target);
  }
  const scan = step('scripts/prose-cues.ts', ['scan', ...checked], agentsRoot);
  checks.push({
    detail: scan.diagnostics.join(' ') || 'No prose cue flagged a line.',
    name: 'prose-cues',
    status: scan.ok ? 'passed' : 'failed',
  });
  const reflow = step('scripts/reflow.ts', [...checked, '--report'], agentsRoot);
  checks.push({
    detail: reflow.diagnostics.join(' ') || 'No residual over-limit line reported.',
    name: 'reflow',
    status: reflow.ok ? 'passed' : 'failed',
  });
  const sanitize = step('scripts/sanitize-hidden.ts', [...directoriesOf(checked)], agentsRoot);
  checks.push({
    detail: sanitize.diagnostics.join(' ') || 'No hidden character to strip.',
    name: 'sanitize',
    status: sanitize.ok ? 'passed' : 'failed',
  });
  const failed = checks.filter((check) => check.status !== 'passed');
  return {
    checked,
    checks,
    exitCode: failed.length === 0 ? 0 : 1,
  };
};

const command: CommandDeclaration<FinishReport> = {
  arity: [1, 64],
  options: {},
  positionals: '<path>...',
  renderText: (report) =>
    [
      ...report.checks.map((check) => `${check.status} ${check.name}: ${check.detail}`),
      `finish: ${report.exitCode === 0 ? 'ready' : 'blocked'} over ${report.checked.length} target(s)`,
    ].join('\n'),
  run: (input) => {
    const agentsRoot = input.agentsRoot ?? agentsRootOf(import.meta.dir);
    if (!FINISH_SCRIPTS.every((script) => exists(resolve(agentsRoot, script)))) {
      throw new CliError('A finish check script is missing from this agents root.');
    }
    return finishContentEdit(input.positionals, agentsRoot);
  },
  script: FINISH_SCRIPT,
  summary: 'Run the reflow and sanitize closeout checks over one content edit.',
};

void runMain(command, import.meta.main);
