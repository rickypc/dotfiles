/**
 * review/server.ts behavior matrix.
 *
 * Scope: shared-suite-integration - the SUT and every module it owns stay real, the artifacts and
 * payload sidecars are real files in the operating-system temporary directory, and the surface is
 * exercised over a real ephemeral listener on 127.0.0.1. This is the durable form of the handoff's
 * "runnable and exercised once" requirement, run against a non-audio payload set with one item
 * deliberately left unpaired so its STALE row is proven.
 */

import { afterAll, describe, expect, test } from 'bun:test';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  artifactExtensions,
  DEFAULT_PORT_BASE,
  DEFAULT_PORT_SPAN,
  loadManifest,
  loadReviewState,
  payloadsFor,
  portForSession,
  type ReviewItem,
  type ReviewManifest,
  type ReviewRoute,
  routeOf,
  saveReviewState,
  startReviewServer,
  variantsOf,
} from '../../../scripts/review/server.js';

const root = await mkdtemp(join(tmpdir(), 'review-server-'));

afterAll(() => {
  // The temporary directory is left to the operating-system janitor; deletion is prohibited.
});

const textArtifact = join(root, 'a.txt');
const svgArtifact = join(root, 'b.svg');
const imageArtifact = join(root, 'c.png');
const audioArtifact = join(root, 'd.mp3');
const jsonArtifact = join(root, 'e.json');
const unpairedArtifact = join(root, 'f.txt');
const directoryArtifact = join(root, 'folder');
const referenceCopy = join(root, 'reference.txt');

const richManifest: ReviewManifest = {
  groups: [
    { id: 'text', items: ['a', 'f', 'folder', 'ghost'], title: 'Text items' },
    { id: 'media', items: ['img', 'snd', 'data'], title: 'Media items' },
  ],
  items: {
    a: {
      artifact: textArtifact,
      group: 'text',
      isolates: 'sentence rewrite',
      name: 'a',
      original: 'The cat sat on the mat.',
      stats: { seconds: 0.42 },
    },
    data: { artifact: jsonArtifact, group: 'media', name: 'data' },
    f: { artifact: unpairedArtifact, group: 'text', name: 'f' },
    folder: { artifact: directoryArtifact, group: 'text', name: 'folder' },
    img: { artifact: imageArtifact, group: 'media', name: 'img' },
    snd: { artifact: audioArtifact, group: 'media', name: 'snd' },
  },
  references: [
    { name: 'good', path: referenceCopy, source: textArtifact },
    { name: 'drift', path: unpairedArtifact, source: textArtifact },
  ],
  title: 'Exercise surface',
  totals: { items: 6 },
};

/** Waits one idle window, then asserts the surface has stopped listening. */
const settleIdle = async (url: string, milliseconds: number): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
  await fetch(url).then(
    () => {
      throw new Error('the idle surface should have stopped');
    },
    () => undefined,
  );
};

const minimalManifest: ReviewManifest = {
  groups: [{ id: 'only', items: ['a'], title: 'Only group' }],
  items: { a: { artifact: textArtifact, group: 'only', name: 'a' } },
};

const writeArtifacts = async (): Promise<void> => {
  await writeFile(textArtifact, 'The cat sat on the mat.');
  await writeFile(`${textArtifact}.payload.json`, '"The cat sat on the mats."\n');
  await writeFile(svgArtifact, '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  await writeFile(`${svgArtifact}.payload.json`, '"<svg></svg>"\n');
  await writeFile(imageArtifact, 'png-bytes');
  await writeFile(`${imageArtifact}.payload.json`, '"png-bytes"\n');
  await writeFile(audioArtifact, 'mp3-bytes');
  await writeFile(`${audioArtifact}.payload.json`, '"mp3-bytes"\n');
  await writeFile(jsonArtifact, '{"ok":true}');
  await writeFile(`${jsonArtifact}.payload.json`, '"{\\"ok\\":true}"\n');
  await writeFile(unpairedArtifact, 'never paired');
  await mkdir(directoryArtifact, { recursive: true });
  await writeFile(referenceCopy, 'The cat sat on the mat.');
};

await writeArtifacts();

describe('loadManifest', () => {
  test('accepts a manifest whose groups name declared items', async () => {
    const path = join(root, 'manifest.json');
    await writeFile(path, JSON.stringify(minimalManifest));
    expect((await loadManifest(path)).groups).toHaveLength(1);
  });

  test('rejects a manifest with no group', async () => {
    const path = join(root, 'no-group.json');
    await writeFile(
      path,
      JSON.stringify({ groups: [], items: { a: { artifact: textArtifact, name: 'a' } } }),
    );
    expect(loadManifest(path)).rejects.toThrow('A review manifest declares at least one group.');
  });

  test('rejects a manifest with no items', async () => {
    const path = join(root, 'no-items.json');
    await writeFile(
      path,
      JSON.stringify({ groups: [{ id: 'x', items: [], title: 'X' }], items: {} }),
    );
    expect(loadManifest(path)).rejects.toThrow('A review manifest declares at least one item.');
  });

  test('rejects a group naming an item the manifest does not declare', async () => {
    const path = join(root, 'ghost-item.json');
    await writeFile(
      path,
      JSON.stringify({
        groups: [{ id: 'x', items: ['ghost'], title: 'X' }],
        items: { a: { artifact: textArtifact, name: 'a' } },
      }),
    );
    expect(loadManifest(path)).rejects.toThrow('which the item manifest does not declare');
  });

  test('rejects an item whose variants repeat a name', async () => {
    const path = join(root, 'duplicate-variant.json');
    await writeFile(
      path,
      JSON.stringify({
        groups: [{ id: 'x', items: ['pair'], title: 'X' }],
        items: {
          pair: {
            artifact: textArtifact,
            group: 'x',
            name: 'pair',
            variants: [
              { artifact: textArtifact, name: 'take-a' },
              { artifact: unpairedArtifact, name: 'take-a' },
            ],
          },
        },
      }),
    );
    expect(loadManifest(path)).rejects.toThrow('declares a duplicate variant name');
  });
});

describe('payloadsFor and variantsOf', () => {
  test('reads every item payload back and reports the unpaired artifact as null', async () => {
    const payloads = await payloadsFor(richManifest);
    expect(payloads.get('a')?.get('')).toBe('The cat sat on the mats.');
    expect(payloads.get('f')?.get('')).toBeNull();
  });

  test('treats a single-artifact item as one unnamed variant', () => {
    expect(variantsOf(richManifest.items.a)).toEqual([
      { artifact: textArtifact, name: '', original: 'The cat sat on the mat.' },
    ]);
  });

  test('returns the item declared variants when it declares them', () => {
    const paired: ReviewItem = {
      artifact: textArtifact,
      group: 'text',
      name: 'pair',
      variants: [
        { artifact: textArtifact, name: 'take-a' },
        { artifact: unpairedArtifact, name: 'take-b' },
      ],
    };
    expect(variantsOf(paired)).toEqual([
      { artifact: textArtifact, name: 'take-a' },
      { artifact: unpairedArtifact, name: 'take-b' },
    ]);
    expect(variantsOf({ ...paired, variants: [] })).toEqual([
      { artifact: textArtifact, name: '', original: undefined },
    ]);
  });

  test('maps each item name to its artifact extension', () => {
    expect(artifactExtensions(richManifest)).toEqual({
      a: '.txt',
      data: '.json',
      f: '.txt',
      folder: '',
      img: '.png',
      snd: '.mp3',
    });
  });
});

describe('loadReviewState and saveReviewState', () => {
  test('returns an empty ledger before the first verdict and after a corrupt file', async () => {
    const stateFile = join(root, 'state.json');
    expect(await loadReviewState(stateFile)).toEqual({});
    await writeFile(stateFile, 'not json');
    expect(await loadReviewState(stateFile)).toEqual({});
  });

  test('writes a pretty-printed state file a human can read directly', async () => {
    const stateFile = join(root, 'pretty-state.json');
    await saveReviewState(stateFile, { a: { note: 'missing period', status: 'fix' } });
    expect(await loadReviewState(stateFile)).toEqual({
      a: { note: 'missing period', status: 'fix' },
    });
  });
});

describe('routeOf', () => {
  const get = (path: string): Request =>
    new Request(`http://127.0.0.1:1${path}`, { method: 'GET' });
  const post = (path: string): Request =>
    new Request(`http://127.0.0.1:1${path}`, { method: 'POST' });
  const at = (path: string): URL => new URL(`http://127.0.0.1:1${path}`);

  test('routes the surface, its state, and its save endpoint', () => {
    expect(routeOf(get('/'), at('/'))).toEqual({ kind: 'page' });
    expect(routeOf(get('/index.html'), at('/index.html'))).toEqual({ kind: 'page' });
    expect(routeOf(get('/state'), at('/state'))).toEqual({ kind: 'state' });
    expect(routeOf(post('/save'), at('/save'))).toEqual({ kind: 'save' });
  });

  test('routes artifact, variant, and reference names', () => {
    expect(routeOf(get('/artifact/a'), at('/artifact/a'))).toEqual({
      kind: 'artifact',
      name: 'a',
      variant: '',
    });
    expect(routeOf(get('/artifact/a/take-b'), at('/artifact/a/take-b'))).toEqual({
      kind: 'artifact',
      name: 'a',
      variant: 'take-b',
    });
    expect(routeOf(get('/artifact/a%20b/x%20y'), at('/artifact/a%20b/x%20y'))).toEqual({
      kind: 'artifact',
      name: 'a b',
      variant: 'x y',
    });
    expect(routeOf(get('/reference/good'), at('/reference/good'))).toEqual({
      kind: 'reference',
      name: 'good',
    });
  });

  test('rejects a save by GET, an unknown method, an unknown path, and an unnamed target', () => {
    expect(routeOf(get('/save'), at('/save')).kind).toBe('notFound');
    expect(routeOf(new Request('http://127.0.0.1:1/', { method: 'DELETE' }), at('/')).kind).toBe(
      'notFound',
    );
    expect(routeOf(get('/other'), at('/other')).kind).toBe('notFound');
    expect(routeOf(get('/artifact/'), at('/artifact/')).kind).toBe('notFound');
    expect(routeOf(get('/artifact/%zz'), at('/artifact/%zz')).kind).toBe('notFound');
    expect(routeOf(get('/artifact/a/%zz'), at('/artifact/a/%zz')).kind).toBe('notFound');
    expect(routeOf(get('/reference/'), at('/reference/')).kind).toBe('notFound');
    expect(routeOf(get('/reference/%zz'), at('/reference/%zz')).kind).toBe('notFound');
  });
});

describe('portForSession', () => {
  test('derives the same port for the same session id and spans the range across ids', () => {
    const port = portForSession('session-f3595942-8e3a-4eb8-9b4b-024a4fb25841');
    expect(port).toBe(portForSession('session-f3595942-8e3a-4eb8-9b4b-024a4fb25841'));
    expect(port).toBeGreaterThanOrEqual(DEFAULT_PORT_BASE);
    expect(port).toBeLessThan(DEFAULT_PORT_BASE + DEFAULT_PORT_SPAN);
    const spread = new Set([
      portForSession('alpha'),
      portForSession('beta'),
      portForSession('gamma'),
      portForSession('delta'),
    ]);
    expect(spread.size).toBeGreaterThan(1);
  });

  test('honours an explicit base and span', () => {
    const port = portForSession('session-a', 9000, 16);
    expect(port).toBeGreaterThanOrEqual(9000);
    expect(port).toBeLessThan(9016);
  });
});

describe('startReviewServer surface rendering', () => {
  test('serves the surface, the diff, the STALE row, the references, and every route', async () => {
    const stateFile = join(root, 'rich-review-state.json');
    const surface = await startReviewServer({
      manifest: richManifest,
      port: 0,
      sessionId: 'test-session-surface',
      stateFile,
    });
    try {
      expect(surface.bound).toBe(true);
      expect(surface.url).toBe(`http://127.0.0.1:${surface.port}`);
      const page = await (await fetch(surface.url)).text();
      expect(page).toContain('Exercise surface');
      expect(page).toContain('STALE: this artifact carries no payload');
      expect(page).toContain('<ins>s</ins>');
      expect(page).toContain('isolates: sentence rewrite');
      expect(page).toContain('seconds 0.42');
      expect(page).toContain('items 6');
      expect(page).toContain('ghost: not in the item manifest.');
      expect(page).toContain('verified identical: 23 bytes, sha256 ');
      expect(page).toContain('NOT identical: copy 12 bytes vs source 23 bytes');
      expect(page).toContain('<audio controls');
      expect(page).toContain('<img loading="lazy"');
      expect(page).toContain('open data');
      expect(page).toContain('Tell the agent to stop the server when you are done reviewing.');

      expect(await (await fetch(`${surface.url}/state`)).json()).toEqual({});

      const fixed = await fetch(`${surface.url}/save`, {
        body: JSON.stringify({ name: 'a', note: 'missing period', status: 'fix' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      expect(await fixed.json()).toEqual({ note: 'missing period', status: 'fix' });
      expect(await (await fetch(`${surface.url}/state`)).json()).toEqual({
        a: { note: 'missing period', status: 'fix' },
      });

      const verified = await fetch(`${surface.url}/save`, {
        body: JSON.stringify({ name: 'a', note: 'ignore me', status: 'ok' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      expect(await verified.json()).toEqual({ note: '', status: 'ok' });
      expect(await (await fetch(`${surface.url}/`)).text()).toContain('class="item done"');

      const artifact = await fetch(`${surface.url}/artifact/a`);
      expect(artifact.status).toBe(200);
      expect(artifact.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect(await artifact.text()).toBe('The cat sat on the mat.');
      expect((await fetch(`${surface.url}/artifact/img`)).headers.get('content-type')).toBe(
        'image/png',
      );
      expect((await fetch(`${surface.url}/artifact/unknown`)).status).toBe(404);
      expect((await fetch(`${surface.url}/artifact/folder`)).status).toBe(404);

      const reference = await fetch(`${surface.url}/reference/good`);
      expect(reference.status).toBe(200);
      expect(await reference.text()).toBe('The cat sat on the mat.');
      expect((await fetch(`${surface.url}/reference/drift`)).status).toBe(404);
      expect((await fetch(`${surface.url}/reference/unknown`)).status).toBe(404);

      const badJson = await fetch(`${surface.url}/save`, { body: 'not json', method: 'POST' });
      expect(badJson.status).toBe(400);
      const badStatus = await fetch(`${surface.url}/save`, {
        body: JSON.stringify({ name: 'a', status: 'maybe' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      expect(badStatus.status).toBe(400);
      const unknownItem = await fetch(`${surface.url}/save`, {
        body: JSON.stringify({ name: 'ghost', status: 'ok' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      expect(unknownItem.status).toBe(400);
      const nonObject = await fetch(`${surface.url}/save`, {
        body: '7',
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      expect(nonObject.status).toBe(400);

      expect((await fetch(`${surface.url}/nope`)).status).toBe(404);
      expect((await fetch(surface.url, { method: 'DELETE' })).status).toBe(404);
    } finally {
      surface.stop();
    }
  });
});

describe('startReviewServer without a manifest', () => {
  // The manifestless guard in itemsFor/references: an artifact or reference request must answer the
  // not-found message instead of dereferencing the absent manifest.
  test('answers an artifact and a reference request when the surface has no manifest', async () => {
    const stateFile = join(root, 'manifestless-review-state.json');
    const surface = await startReviewServer({
      port: 0,
      sessionId: 'test-session-manifestless',
      stateFile,
    });
    try {
      const artifact = await fetch(`${surface.url}/artifact/a`);
      expect(artifact.status).toBe(404);
      expect(await artifact.text()).toContain('Unknown item: a');

      const reference = await fetch(`${surface.url}/reference/good`);
      expect(reference.status).toBe(404);
      expect(await reference.text()).toContain('Unknown reference: good');
    } finally {
      surface.stop();
    }
  });
});

describe('startReviewServer session routes', () => {
  test('serves an A/B pair as two variant columns of one row', async () => {
    const stateFile = join(root, 'pair-review-state.json');
    const pairedManifest: ReviewManifest = {
      groups: [{ id: 'pairs', items: ['pair'], title: 'A and B' }],
      items: {
        pair: {
          artifact: textArtifact,
          group: 'pairs',
          isolates: 'the take',
          name: 'pair',
          variants: [
            { artifact: textArtifact, name: 'take-a', original: 'The cat sat.' },
            { artifact: unpairedArtifact, name: 'take-b' },
          ],
        },
      },
      title: 'A/B pair',
    };
    const surface = await startReviewServer({
      manifest: pairedManifest,
      port: 0,
      sessionId: 'test-session-pair',
      stateFile,
    });
    try {
      const page = await (await fetch(surface.url)).text();
      expect(page).toContain('variant-column');
      expect(page).toContain('take-a');
      expect(page).toContain('take-b');
      expect(page).toContain('<ins>on</ins>');
      expect(page).toContain('STALE: this artifact carries no payload');
      const first = await fetch(`${surface.url}/artifact/pair/take-a`);
      expect(first.status).toBe(200);
      expect(await first.text()).toBe('The cat sat on the mat.');
      const second = await fetch(`${surface.url}/artifact/pair/take-b`);
      expect(second.status).toBe(200);
      const missing = await fetch(`${surface.url}/artifact/pair/take-c`);
      expect(missing.status).toBe(404);
    } finally {
      surface.stop();
    }
  });

  test('rejects a save body that is not JSON', async () => {
    const surface = await startReviewServer({
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-badjson',
      stateFile: join(root, 'badjson-state.json'),
    });
    try {
      const response = await fetch(`${surface.url}/save`, {
        body: 'not json',
        headers: { 'content-type': 'text/plain' },
        method: 'POST',
      });
      expect(response.status).toBe(400);
      expect(await response.text()).toContain('Body must be JSON.');
    } finally {
      surface.stop();
    }
  });

  test('rejects a save status that is neither ok nor fix', async () => {
    const surface = await startReviewServer({
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-badstatus',
      stateFile: join(root, 'badstatus-state.json'),
    });
    try {
      const response = await fetch(`${surface.url}/save`, {
        body: JSON.stringify({ name: 'a', status: 'maybe' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      expect(response.status).toBe(400);
      expect(await response.text()).toContain('Status must be "ok" or "fix".');
    } finally {
      surface.stop();
    }
  });

  test('answers an unmatched POST with the route fallback', async () => {
    const surface = await startReviewServer({
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-postmiss',
      stateFile: join(root, 'postmiss-state.json'),
    });
    try {
      const response = await fetch(`${surface.url}/missing`, { method: 'POST' });
      expect(response.status).toBe(404);
    } finally {
      surface.stop();
    }
  });
});

describe('startReviewServer session route fallbacks', () => {
  test('serves a session own route beside the surface and lists it', async () => {
    const stateFile = join(root, 'routes-review-state.json');
    const demo: ReviewRoute = {
      handler: (_request, context) =>
        new Response(`demo for ${context.sessionId}`, { status: 200 }),
      method: 'GET',
      path: '/demo',
    };
    const surface = await startReviewServer({
      manifest: minimalManifest,
      port: 0,
      routes: [demo],
      sessionId: 'test-session-routes',
      stateFile,
    });
    try {
      expect(surface.routes).toEqual([demo]);
      const demoResponse = await fetch(`${surface.url}/demo`);
      expect(demoResponse.status).toBe(200);
      expect(await demoResponse.text()).toBe('demo for test-session-routes');
      const page = await (await fetch(surface.url)).text();
      expect(page).toContain('This session also serves');
      expect(page).toContain('GET /demo');

      const late: ReviewRoute = {
        handler: () => Response.json({ late: true }),
        method: 'POST',
        path: '/late',
      };
      surface.addRoute(late);
      expect(surface.routes).toContain(late);
      const lateResponse = await fetch(`${surface.url}/late`, {
        body: '{}',
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });
      expect(await lateResponse.json()).toEqual({ late: true });
    } finally {
      surface.stop();
    }
  });

  test('lists session routes on the bare index when no manifest is registered', async () => {
    const stateFile = join(root, 'bare-routes-state.json');
    const demo: ReviewRoute = {
      handler: () => new Response('bare demo', { status: 200 }),
      method: 'GET',
      path: '/bare-demo',
    };
    const surface = await startReviewServer({
      port: 0,
      routes: [demo],
      sessionId: 'test-session-bare-routes',
      stateFile,
    });
    try {
      const page = await (await fetch(surface.url)).text();
      expect(page).toContain('GET /bare-demo');
      expect(page).toContain('Port ');
      const response = await fetch(`${surface.url}/bare-demo`);
      expect(await response.text()).toBe('bare demo');
    } finally {
      surface.stop();
    }
  });

  test('serves a session route with no manifest as a plain index', async () => {
    const stateFile = join(root, 'bare-review-state.json');
    const surface = await startReviewServer({
      port: 0,
      sessionId: 'test-session-bare',
      stateFile,
    });
    try {
      const page = await (await fetch(surface.url)).text();
      expect(page).toContain('Session test-session-bare');
      expect(page).toContain(`Port ${surface.port} serves these routes`);
      expect(page).not.toContain('<li class="item');
      expect((await fetch(`${surface.url}/save`, { body: '{}', method: 'POST' })).status).toBe(400);
    } finally {
      surface.stop();
    }
  });

  test('returns the same handle for the same session, never a second listener', async () => {
    const stateFile = join(root, 'once-review-state.json');
    const first = await startReviewServer({
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-once',
      stateFile,
    });
    try {
      const again = await startReviewServer({
        manifest: minimalManifest,
        port: 0,
        sessionId: 'test-session-once',
        stateFile,
      });
      expect(again).toBe(first);
      expect(again.port).toBe(first.port);
      expect(again.url).toBe(first.url);
    } finally {
      first.stop();
    }
  });
});

describe('startReviewServer lifecycle', () => {
  test('stops the joined listener when the caller stops the joined handle', async () => {
    const sessionFile = join(root, 'stopped-foreign.json');
    await writeFile(
      sessionFile,
      JSON.stringify({
        session: {
          pid: 42_425,
          port: 4568,
          startedAt: '2026-12-12T00:00:00.000Z',
          stateFile: '/run/state.json',
          url: 'http://127.0.0.1:4568',
        },
      }),
    );
    const signals: number[] = [];
    const joined = await startReviewServer({
      isAlive: (pid: number) => pid === 42_425,
      manifest: minimalManifest,
      sessionFile,
      sessionId: 'stopped-foreign',
      stateFile: join(root, 'stopped-state.json'),
    });
    const realKill = process.kill.bind(process);
    process.kill = ((pid: number, name: string) => {
      if (pid === 42_425) {
        signals.push(pid);
        return true;
      }
      return realKill(pid, name);
    }) as typeof process.kill;
    try {
      joined.stop();
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(signals).toContain(42_425);
    } finally {
      process.kill = realKill;
    }
  });

  test('ignores addRoute on a joined handle it does not own', async () => {
    const sessionFile = join(root, 'joined-addroute.json');
    await writeFile(
      sessionFile,
      JSON.stringify({
        session: {
          pid: 42_426,
          port: 4569,
          startedAt: '2026-12-12T00:00:00.000Z',
          stateFile: '/run/state.json',
          url: 'http://127.0.0.1:4569',
        },
      }),
    );
    const joined = await startReviewServer({
      isAlive: (pid: number) => pid === 42_426,
      manifest: minimalManifest,
      sessionFile,
      sessionId: 'joined-addroute',
      stateFile: join(root, 'joined-addroute-state.json'),
    });
    const realKill = process.kill.bind(process);
    process.kill = ((pid: number, name: string) => {
      if (pid === 42_426) {
        return true;
      }
      return realKill(pid, name);
    }) as typeof process.kill;
    try {
      expect(
        joined.addRoute({ handler: () => new Response('never'), method: 'GET', path: '/x' }),
      ).toBeUndefined();
      expect(joined.routes).toEqual([]);
    } finally {
      process.kill = realKill;
      joined.stop();
    }
  });

  test('takes an ephemeral port when the derived port is already bound', async () => {
    const blocker = Bun.serve({ fetch: () => new Response('x'), hostname: '127.0.0.1', port: 0 });
    try {
      const derived = portForSession('test-session-collision');
      const occupied = Bun.serve({
        fetch: () => new Response('x'),
        hostname: '127.0.0.1',
        port: derived,
      });
      try {
        const surface = await startReviewServer({
          manifest: minimalManifest,
          port: derived,
          sessionId: 'test-session-collision',
          stateFile: join(root, 'collision-state.json'),
        });
        try {
          expect(surface.port).not.toBe(derived);
          expect((await fetch(surface.url)).status).toBe(200);
        } finally {
          surface.stop();
        }
      } finally {
        occupied.stop(true);
      }
    } finally {
      blocker.stop(true);
    }
  });
});

describe('startReviewServer idle auto-stop', () => {
  test('stops itself after the idle window so a forgotten session never becomes a zombie', async () => {
    const stateFile = join(root, 'idle-state.json');
    const surface = await startReviewServer({
      idleShutdownMs: 250,
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-idle',
      stateFile,
    });
    const url = surface.url;
    // Activity restarts the window, so a session under review stays alive across requests that
    // keep arriving inside the window.
    for (let round = 0; round < 3; round += 1) {
      await new Promise((resolve) => setTimeout(resolve, 40));
      expect((await fetch(url)).status).toBe(200);
    }
    await settleIdle(url, 330);
  });

  test('stops the idle window only after the last request, not on a fixed schedule', async () => {
    const stateFile = join(root, 'idle-schedule-state.json');
    const surface = await startReviewServer({
      idleShutdownMs: 250,
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-idle-schedule',
      stateFile,
    });
    const url = surface.url;
    expect((await fetch(url)).status).toBe(200);
    // A request inside the window restarts it, so the stop lands one window after the last
    // request rather than one window after the first.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await fetch(url)).status).toBe(200);
    await settleIdle(url, 330);
  });

  test('a zero idle window disables the auto-stop and leaves the stop to the caller', async () => {
    const stateFile = join(root, 'idle-zero-state.json');
    const surface = await startReviewServer({
      idleShutdownMs: 0,
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-idle-zero',
      stateFile,
    });
    try {
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect((await fetch(surface.url)).status).toBe(200);
    } finally {
      surface.stop();
      await fetch(surface.url).then(
        () => {
          throw new Error('the zero-window surface should have stopped');
        },
        () => undefined,
      );
    }
  });
});

describe('startReviewServer session records', () => {
  test('releases the in-process slot so a later run for the same session binds again', async () => {
    const stateFile = join(root, 'release-state.json');
    const first = await startReviewServer({
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-release',
      stateFile,
    });
    first.stop();
    const second = await startReviewServer({
      manifest: minimalManifest,
      port: 0,
      sessionId: 'test-session-release',
      stateFile,
    });
    try {
      expect(second.bound).toBe(true);
      expect(second).not.toBe(first);
    } finally {
      second.stop();
    }
  });

  test('joins a live session owned by another process instead of binding a second port', async () => {
    const sessionFile = join(root, 'foreign-session.json');
    await writeFile(
      sessionFile,
      JSON.stringify({
        session: {
          pid: 42_424,
          port: 4567,
          startedAt: '2026-12-12T00:00:00.000Z',
          stateFile: '/run/state.json',
          url: 'http://127.0.0.1:4567',
        },
      }),
    );
    const joined = await startReviewServer({
      isAlive: (pid: number) => pid === 42_424,
      manifest: minimalManifest,
      sessionFile,
      sessionId: 'foreign-session',
      stateFile: join(root, 'foreign-state.json'),
    });
    expect(joined.bound).toBe(false);
    expect(joined.port).toBe(4567);
    expect(joined.url).toBe('http://127.0.0.1:4567');
    expect(joined.stateFile).toBe('/run/state.json');
    expect(joined.routes).toEqual([]);
    const second = await startReviewServer({
      isAlive: (pid: number) => pid === 42_424,
      manifest: minimalManifest,
      sessionFile,
      sessionId: 'foreign-session',
      stateFile: join(root, 'foreign-state.json'),
    });
    expect(second.port).toBe(joined.port);
    expect(second.url).toBe(joined.url);
    expect(second.bound).toBe(false);
  });

  test('reclaims the port of a dead session record', async () => {
    const sessionFile = join(root, 'dead-session.json');
    await writeFile(
      sessionFile,
      JSON.stringify({
        session: {
          pid: 999_999,
          port: 4321,
          startedAt: '2026-12-12T00:00:00.000Z',
          stateFile: '/run/state.json',
          url: 'http://127.0.0.1:4321',
        },
      }),
    );
    const reclaimed = await startReviewServer({
      isAlive: () => false,
      manifest: minimalManifest,
      port: 0,
      sessionFile,
      sessionId: 'dead-session',
      stateFile: join(root, 'reclaimed-state.json'),
    });
    try {
      expect(reclaimed.bound).toBe(true);
      expect(reclaimed.port).toBeGreaterThan(0);
      expect(reclaimed.port).not.toBe(4321);
    } finally {
      reclaimed.stop();
    }
  });
});

describe('startReviewServer byte windows', () => {
  test('answers 404 through the read-failure path when a declared artifact is missing on disk', async () => {
    const missing = join(root, 'never-written.bin');
    const surface = await startReviewServer({
      manifest: {
        groups: [{ id: 'gone', items: ['gone'], title: 'Gone' }],
        items: { gone: { artifact: missing, group: 'gone', name: 'gone' } },
        title: 'Missing artifact',
        totals: { items: 1 },
      },
      port: 0,
      sessionId: 'test-session-missing-artifact',
      stateFile: join(root, 'missing-artifact-state.json'),
    });
    try {
      const response = await fetch(`${surface.url}/artifact/gone`);
      expect(response.status).toBe(404);
      expect(await response.text()).toBe(`Unreadable artifact: ${missing}`);
    } finally {
      surface.stop();
    }
  });

  test('serves byte windows as 206 slices and refuses unsatisfiable ones', async () => {
    const stateFile = join(root, 'range-review-state.json');
    const surface = await startReviewServer({
      manifest: richManifest,
      port: 0,
      sessionId: 'test-session-ranges',
      stateFile,
    });
    try {
      const head = await fetch(`${surface.url}/artifact/a`, { headers: { range: 'bytes=0-3' } });
      expect(head.status).toBe(206);
      expect(head.headers.get('content-range')).toBe('bytes 0-3/23');
      expect(await head.text()).toBe('The ');
      const tail = await fetch(`${surface.url}/artifact/a`, { headers: { range: 'bytes=-4' } });
      expect(tail.status).toBe(206);
      expect(tail.headers.get('content-range')).toBe('bytes 19-22/23');
      expect(await tail.text()).toBe('mat.');
      const openEnded = await fetch(`${surface.url}/artifact/a`, {
        headers: { range: 'bytes=5-' },
      });
      expect(openEnded.status).toBe(206);
      expect(openEnded.headers.get('content-range')).toBe('bytes 5-22/23');
      // A bare "bytes=-" names no bytes, so the window spans the whole body.
      const bare = await fetch(`${surface.url}/artifact/a`, { headers: { range: 'bytes=-' } });
      expect(bare.status).toBe(206);
      expect(bare.headers.get('content-range')).toBe('bytes 0-22/23');
      // A window past the end is unsatisfiable, so the listener refuses it instead of the 200 body.
      const beyond = await fetch(`${surface.url}/artifact/a`, {
        headers: { range: 'bytes=99-100' },
      });
      expect(beyond.status).toBe(416);
    } finally {
      surface.stop();
    }
  });
});
