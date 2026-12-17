import { expect, test } from 'bun:test';
import { distillPlan, parsePlan } from '../../../scripts/knowledge-base/distill-plan.js';
import type { FileSystem } from '../../../utils/filesystem.js';
import { runKnowledgeBase as run } from '../../helper/knowledge-base.js';

const planPath = '/work/.agents/plans/scope/demo.md';
const plan = [
  '---',
  'title: "Demo Plan"',
  'plan_index: "scope"',
  'status: "completed"',
  '---',
  '',
  '## 1. TARGET DIRECTIVES',
  'Objective line.',
  '',
  '## 2. VARIABLE DEFINITION MATRIX',
  'Matrix',
  '',
  '## 3. CHRONOLOGICAL WORKFLOW',
  '- [x] S1 | step | decision: keep the verb thin',
  '- [x] S2 | step | no decision here',
  '',
  '## 4. TOOL STRATEGY & FALLBACKS',
  'Strategy',
  '',
  '## 5. SYSTEMATIC VERIFICATION CHECKLIST',
  'Checklist',
  '',
  '## 6. RIGID OUTPUT SCHEMA',
  'Schema',
].join('\n');
const delta = JSON.stringify({
  caps: [
    { id: 'over', planned: 2, used: 3 },
    { id: 'under', planned: 4, used: 1 },
  ],
  deviations: [{ class: 'env-fact', note: 'the daemon holds the cache' }],
  plan: 'demo.md',
  schemaVersion: 1,
  score: 0.5,
  steps: { completed: 2, planned: 2, skipped: 0 },
  unforeseen: 1,
});
const fileSystemWith = (deltaContent: string | undefined, planContent = plan): FileSystem => ({
  exists: async (path) => path.endsWith('.delta.json') && deltaContent !== undefined,
  mkdir: async () => undefined,
  readdir: async () => [],
  readFile: async (path) => (path.endsWith('.delta.json') ? (deltaContent ?? '') : planContent),
  rm: async () => undefined,
  writeFile: async () => undefined,
});
test('distillPlan prints the decisions, the deviations, the exceeded caps and the method', async () => {
  const text = await distillPlan(fileSystemWith(delta), planPath);
  expect(text).toContain('plan: Demo Plan');
  expect(text).toContain('scope: scope');
  expect(text).toContain('objective: Objective line.');
  expect(text).toContain('- keep the verb thin');
  expect(text).not.toContain('no decision here');
  expect(text).toContain('- env-fact: the daemon holds the cache');
  expect(text).toContain('- cap over: 3 used of 2');
  expect(text).not.toContain('cap under');
  expect(text).toContain('method:');
});
test('distillPlan without a delta record omits the deviation block', async () => {
  const text = await distillPlan(fileSystemWith(undefined), planPath);
  expect(text).not.toContain('deviations:');
});
test('distillPlan rejects a relative path, a plan outside .agents/plans, and a bad delta', async () => {
  expect(distillPlan(fileSystemWith(undefined), 'plan.md')).rejects.toThrow('absolute');
  expect(distillPlan(fileSystemWith(undefined), '/work/plan.md')).rejects.toThrow('.agents/plans');
  expect(distillPlan(fileSystemWith('{oops'), planPath)).rejects.toThrow(/valid JSON/u);
});
test('parsePlan rejects a missing frontmatter, an unsupported field, a bad heading and an empty field', () => {
  expect(() => parsePlan('no frontmatter')).toThrow('frontmatter');
  expect(() => parsePlan(plan.replace('status:', 'extra: true\nstatus:'))).toThrow('unsupported');
  expect(() => parsePlan(plan.replace('## 5. SYSTEMATIC', '## 5. BROKEN'))).toThrow(
    'template order',
  );
  expect(() => parsePlan(plan.replace('title: "Demo Plan"', 'title:'))).toThrow('title');
  expect(() => parsePlan(plan.replace('Objective line.', ''))).toThrow('TARGET DIRECTIVES');
});
test('the distill-plan command prints the distillation through the CLI', async () => {
  const out: string[] = [];
  await run(
    ['distill-plan', planPath],
    (message) => out.push(message),
    undefined,
    undefined,
    undefined,
    undefined,
    async () => 'distilled text',
  );
  expect(out[0]).toContain('distilled text');
});
