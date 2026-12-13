import { expect, mock, test } from 'bun:test';

import { run } from '../../../../../scripts/loom/skill-manager/index.js';
import { usage } from '../../../../../scripts/loom/skill-manager/usage.js';
import type { FileSystem } from '../../../../../utils/filesystem.js';
import { memoryFileSystem } from '../../../../utils/skill-manager/maintenance-fixture.js';

const DEMO_SKILL = `# Demo

## 1. Role

Own the demo lane. Every demo must carry a state file.

A demo never runs without a human who will close it.

## 2. Usage

The caller always passes one session id and never a port.

Only the derived port is bound, so a second listener cannot appear.
`;

const asFileSystem = (memory: ReturnType<typeof memoryFileSystem>): FileSystem =>
  ({ ...memory.fileSystem, mkdir: async () => undefined, rm: async () => undefined }) as FileSystem;

test('dispatches the comprehension route to the maintain lane', async () => {
  const memory = memoryFileSystem({
    '/r/evals/skills/demo/manifest.json': '{}\n',
    '/r/skills/demo/SKILL.md': DEMO_SKILL,
  });
  const write = mock();
  await run(
    ['comprehension', '/r', 'skills/demo/SKILL.md', '--write'],
    undefined,
    write,
    asFileSystem(memory),
  );
  const draft = JSON.parse(write.mock.calls[0]?.[0] as string);
  expect(draft.status).toBe('written');
  expect(draft.setPath).toBe('evals/skills/demo/comprehension/SKILL.json');
  expect(draft.probeCount).toBe(4);
  expect(memory.files.get('/r/evals/skills/demo/comprehension/SKILL.json')).toContain(
    '"kind": "comprehension"',
  );
  expect(usage()).toContain('Usage');
});
