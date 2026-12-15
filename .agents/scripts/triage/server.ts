/**
 * triage/server.ts - The generic review-server library owned by the triage-for-human skill.
 *
 * The caller names a session; this module gives that session one port. `startReviewServer`
 * derives a stable port from the session id, binds it once, and hands back a handle. Asking for
 * the same session again returns the same port, never a second listener. What the session serves
 * is its own business: it registers routes (`addRoute`) - `/demo`, `/report`, anything - and the
 * built-in item-review surface is mounted only when a manifest is supplied.
 *
 * The built-in surface renders, per item: the payload read back out of the artifact's paired
 * sidecar (never recomputed; a missing payload renders an explicit STALE marker), the
 * original-versus-payload diff, the stats line, a `correct` flag plus note, verified-row
 * collapse, and `/state` plus `/save` over one inspectable state file. A reference copy is served
 * only after its hash and size match its source. One port per session, one stop handle, and an
 * idle auto-stop so a forgotten session never becomes a zombie.
 */

import { createHash } from 'node:crypto';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { readPayload } from '../../utils/review-surface/pairing.js';
import { diffHtml, escapeText } from './diff.js';
import { referenceVerificationLine, verifyReferenceCopy } from './reference-copy.js';
import {
  processIsAlive,
  type ReviewSessionEntry,
  readReviewSession,
  releaseReviewSession,
  reviewSessionPath,
  sessionKeyOf,
  stopReviewSession,
} from './review-session.js';

/** What one stop needs: the listener to close, the slot to release, and the session it belonged to. */
interface LifecycleStopInput {
  readonly listener: { readonly port: number; readonly stop: () => void };
  readonly options: ReviewServerOptions;
  readonly sessionFile: string;
  readonly sessionKey: string;
}

/** One persisted verdict: a correct flag plus the note that explains a defect. */
export interface ReviewEntry {
  readonly note: string;
  readonly status: 'fix' | 'ok' | '';
}

/** What one request handler receives: the request plus the session it arrived on. */
export interface ReviewRequestContext {
  readonly port: number;
  readonly sessionId: string;
}

/** One handler the session registered, addressed by method and exact path. */
export interface ReviewRoute {
  readonly handler: (
    request: Request,
    context: ReviewRequestContext,
  ) => Response | Promise<Response>;
  readonly method: string;
  readonly path: string;
}

/** A running review surface and the handle that adds routes and stops it. */
export interface ReviewServerHandle {
  readonly addRoute: (route: ReviewRoute) => void;
  /** True when this process owns the listener; false when it joined one another process owns. */
  readonly bound: boolean;
  readonly port: number;
  readonly routes: readonly ReviewRoute[];
  readonly sessionFile: string;
  readonly sessionId: string;
  readonly stateFile: string;
  readonly stop: () => void;
  readonly url: string;
}

/** Options for one review-server run. The session id is the only thing the caller must know. */
export interface ReviewServerOptions {
  readonly idleShutdownMs?: number;
  /** Liveness probe for another process session record; the real process table by default. */
  readonly isAlive?: (pid: number) => boolean;
  readonly manifest?: TriageManifest;
  readonly port?: number;
  readonly routes?: readonly ReviewRoute[];
  /** Where the session record lives; the default is one file per session key. */
  readonly sessionFile?: string;
  readonly sessionId: string;
  readonly stateFile: string;
}

export type ReviewState = Readonly<Record<string, ReviewEntry>>;

/** One route of the built-in review surface. */
type Route =
  | { readonly kind: 'artifact'; readonly name: string; readonly variant: string }
  | { readonly kind: 'notFound' }
  | { readonly kind: 'page' }
  | { readonly kind: 'reference'; readonly name: string }
  | { readonly kind: 'save' }
  | { readonly kind: 'state' };

/** The dependencies one surface\u0027s request handlers need, resolved before the listener binds. */

interface SurfaceDeps {
  readonly context: ReviewRequestContext;
  readonly manifest: TriageManifest | undefined;
  readonly routes: readonly ReviewRoute[];
  readonly stateFile: string;
}

/** One group of items, rendered in manifest order. */
export interface TriageGroup {
  readonly id: string;
  readonly items: readonly string[];
  readonly title: string;
}

/** One reviewable item. The payload is never declared here; it is read back from the artifact. */
export interface TriageItem {
  readonly artifact: string;
  readonly group: string;
  readonly isolates?: string;
  readonly name: string;
  readonly original?: string;
  readonly stats?: Readonly<Record<string, number | string>>;
  /**
   * The item's variants - one artifact per variant column, so an A/B pair renders as two columns
   * of the same row instead of two rows or a route per file. Absent means one artifact.
   */
  readonly variants?: readonly TriageVariant[];
}

/** The whole surface configuration. */
export interface TriageManifest {
  readonly groups: readonly TriageGroup[];
  readonly items: Readonly<Record<string, TriageItem>>;
  readonly references?: readonly TriageReference[];
  readonly title?: string;
  readonly totals?: Readonly<Record<string, number | string>>;
}

/** An external reference to serve beside the surface, only once verified identical. */
export interface TriageReference {
  readonly name: string;
  readonly path: string;
  readonly source: string;
}

/** One artifact of an item: its own path, its own paired payload, its own optional original. */
export interface TriageVariant {
  readonly artifact: string;
  readonly name: string;
  readonly original?: string;
}

/** How long an idle server waits for another request before stopping itself. */
export const DEFAULT_IDLE_SHUTDOWN_MS = 30 * 60 * 1000;

/** Base of the deterministic per-session port range, and how many ports that range spans. */
export const DEFAULT_PORT_BASE = 8787;
export const DEFAULT_PORT_SPAN = 256;

/** Content types for served artifacts, keyed by extension. */
const ARTIFACT_TYPES: Readonly<Record<string, string>> = {
  '.css': 'text/css',
  '.gif': 'image/gif',
  '.html': 'text/html; charset=utf-8',
  '.jpeg': 'image/jpeg',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.wav': 'audio/wav',
  '.webp': 'image/webp',
};

/** Extensions the client renders inline; anything else falls back to an open link. */
const AUDIO_EXTENSIONS = new Set(['.m4a', '.mp3', '.wav']);
const IMAGE_EXTENSIONS = new Set(['.gif', '.jpeg', '.jpg', '.png', '.svg', '.webp']);

/** The marker a row shows when its artifact carries no paired payload. */
export const STALE_MARKER =
  'STALE: this artifact carries no payload - rebuild it before trusting this row';

const ARTIFACT_PREFIX = '/artifact/';
const REFERENCE_PREFIX = '/reference/';

/** The inline channel element for one artifact, or an open link when the type is not playable. */
const artifactChannel = (itemName: string, variant: TriageVariant): string => {
  const extension = extname(variant.artifact).toLowerCase();
  const suffix = variant.name.length > 0 ? `/${encodeURIComponent(variant.name)}` : '';
  const source = `${ARTIFACT_PREFIX}${encodeURIComponent(itemName)}${suffix}`;
  const label = variant.name.length > 0 ? `${itemName} ${variant.name}` : itemName;
  if (AUDIO_EXTENSIONS.has(extension)) {
    return `<audio controls preload="none" src="${source}"></audio>`;
  }
  if (IMAGE_EXTENSIONS.has(extension)) {
    return `<img loading="lazy" alt="${escapeText(label)}" src="${source}">`;
  }
  return `<a class="open" href="${source}">open ${escapeText(label)}</a>`;
};

/** Item extensions for the inline-channel script, keyed by item name. */
export const artifactExtensions = (manifest: TriageManifest): Readonly<Record<string, string>> =>
  Object.fromEntries(
    Object.values(manifest.items).map((item) => [item.name, extname(item.artifact).toLowerCase()]),
  );

/** The diff block: original with red removals beside the payload with green additions. */
const diffBlock = (original: string, payload: string): string => {
  const { originalHtml, payloadHtml } = diffHtml(original, payload);
  return `<div class="src original">${originalHtml}</div><div class="src payload">${payloadHtml}</div>`;
};

/** Injects a value as JSON for the client, with `<` escaped so nothing breaks out. */
const injectedJson = (value: unknown): string => JSON.stringify(value).replaceAll('<', '\\u003c');

/** Reads the state file, or an empty ledger before the first verdict. */
export const loadReviewState = async (stateFile: string): Promise<ReviewState> => {
  try {
    return JSON.parse(await readFile(stateFile, 'utf8')) as ReviewState;
  } catch {
    return {};
  }
};

/** The references block, each line stating its verified-identity evidence. */
const referencesHtml = async (manifest: TriageManifest): Promise<string> => {
  const lines = await Promise.all(
    (manifest.references ?? []).map(async (reference) => {
      const verification = await verifyReferenceCopy(reference.path, reference.source);
      return `<li>${escapeText(reference.name)}: ${escapeText(referenceVerificationLine(verification))}</li>`;
    }),
  );
  return lines.length > 0 ? `<h2>References</h2><ul class="references">${lines.join('')}</ul>` : '';
};

/** Writes the state file pretty-printed so the human can read it directly. */
export const saveReviewState = async (stateFile: string, state: ReviewState): Promise<void> => {
  await writeFile(stateFile, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
};

/** Renders the per-item stats line: generation seconds, sizes, chunk counts, or any labels. */
const statsLine = (item: TriageItem): string => {
  const stats = Object.entries(item.stats ?? {}).map(([label, value]) => `${label} ${value}`);
  return stats.length > 0 ? `<span class="stats">${escapeText(stats.join(' | '))}</span>` : '';
};

/** The header totals, the numbers that tell the human where the cost sits. */
const totalsLine = (manifest: TriageManifest): string => {
  const totals = Object.entries(manifest.totals ?? {}).map(([label, value]) => `${label} ${value}`);
  return totals.length > 0 ? `<p class="totals">${escapeText(totals.join(' | '))}</p>` : '';
};

/** One variant column: its payload read back, its diff, its inline channel. */
const variantBlock = (item: TriageItem, variant: TriageVariant, payload: string | null): string => {
  const label =
    variant.name.length > 0 ? `<span class="variant">${escapeText(variant.name)}</span>` : '';
  const original = variant.original ?? '';
  const body =
    payload === null
      ? `<div class="src stale">${escapeText(STALE_MARKER)}</div>`
      : original.length > 0
        ? diffBlock(original, payload)
        : `<div class="src payload">${escapeText(payload)}</div>`;
  return `<div class="variant-column">${label}${body}<div class="channel">${artifactChannel(
    item.name,
    variant,
  )}</div></div>`;
};

/** The item's artifacts: its variants when it declares them, otherwise its single artifact. */
export const variantsOf = (item: TriageItem): readonly TriageVariant[] =>
  item.variants !== undefined && item.variants.length > 0
    ? item.variants
    : [{ artifact: item.artifact, name: '', original: item.original }];

/** Rejects an item whose variants repeat a name. */
const checkVariants = (name: string, item: TriageItem): void => {
  const names = variantsOf(item).map((variant) => variant.name);
  if (new Set(names).size !== names.length) {
    throw new Error(`Item ${name} declares a duplicate variant name.`);
  }
};

/** Rejects a manifest whose groups name items it does not declare. */
const checkGroups = (manifest: TriageManifest): void => {
  for (const group of manifest.groups) {
    for (const name of group.items) {
      const item = manifest.items[name];
      if (item === undefined) {
        throw new Error(
          `Group ${group.id} names ${name}, which the item manifest does not declare.`,
        );
      }
      checkVariants(name, item);
    }
  }
};

/** Rejects a manifest whose groups name items it does not declare or whose variants repeat a name. */
const checkManifestShape = (manifest: TriageManifest): void => {
  if (!Array.isArray(manifest.groups) || manifest.groups.length === 0) {
    throw new Error('A review manifest declares at least one group.');
  }
  if (manifest.items === undefined || Object.keys(manifest.items).length === 0) {
    throw new Error('A review manifest declares at least one item.');
  }
  checkGroups(manifest);
};

/** Parses and validates a manifest file. */
export const loadManifest = async (manifestPath: string): Promise<TriageManifest> => {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as TriageManifest;
  checkManifestShape(manifest);
  return manifest;
};

/** Reads every item's payload back out of its artifacts, keyed by item then variant name. */
export const payloadsFor = async (
  manifest: TriageManifest,
): Promise<ReadonlyMap<string, ReadonlyMap<string, string | null>>> => {
  const entries = await Promise.all(
    Object.values(manifest.items).map(async (item) => {
      const variants = variantsOf(item);
      const payloads = await Promise.all(
        variants.map(
          async (variant) => [variant.name, await readPayload(variant.artifact)] as const,
        ),
      );
      return [item.name, new Map(payloads)] as const;
    }),
  );
  return new Map(entries);
};

/** One row: full payload text per variant, the diff, the inline artifact, the controls, the stats. */
const rowHtml = (
  item: TriageItem,
  payloads: ReadonlyMap<string, string | null>,
  entry: ReviewEntry | undefined,
): string => {
  const done = entry?.status === 'ok';
  const body = variantsOf(item)
    .map((variant) => variantBlock(item, variant, payloads.get(variant.name) ?? null))
    .join('');
  const isolates =
    item.isolates === undefined
      ? ''
      : `<span class="isolates">isolates: ${escapeText(item.isolates)}</span>`;
  const controls = `<div class="row"><label><input type="checkbox" class="ok" data-name="${escapeText(
    item.name,
  )}"${done ? ' checked' : ''}> correct</label>
<input type="text" class="note" data-name="${escapeText(item.name)}" placeholder="note: what to fix, or what to test" value="${escapeText(
    entry?.note ?? '',
  )}"> ${isolates}${statsLine(item)}<span class="saved" data-name="${escapeText(item.name)}"></span></div>`;
  const summary = `${done ? '[ok]' : '[ ]'} ${escapeText(item.name)}`;
  return `<li class="item${done ? ' done' : ''}" data-name="${escapeText(item.name)}">
<details${done ? '' : ' open'}><summary>${summary}</summary>
${body}${controls}</details></li>`;
};

/** One group heading plus its rows. */
const groupHtml = (
  group: TriageGroup,
  manifest: TriageManifest,
  payloads: ReadonlyMap<string, ReadonlyMap<string, string | null>>,
  state: ReviewState,
): string => {
  const rows = group.items.map((name) => {
    const item = manifest.items[name];
    if (item === undefined) {
      return `<li class="missing">${escapeText(name)}: not in the item manifest.</li>`;
    }
    return rowHtml(item, payloads.get(item.name) ?? new Map(), state[item.name]);
  });
  return `<h2>${escapeText(group.title)}</h2><ul class="group">${rows.join('')}</ul>`;
};

const PAGE_STYLE = `body{font-family:system-ui;max-width:52rem;margin:2rem auto;padding:0 1rem}
h1{font-size:1.15rem}h2{font-size:1rem;color:#444;margin-top:2.4rem}
ul{list-style:none;padding:0}li{margin:1rem 0;border-bottom:1px solid #eee;padding-bottom:.6rem}
li.done{background:#eef8ee;border:1px solid #cde8cd;border-radius:8px;padding:.6rem .8rem}
li.missing{color:#a11}.row{display:flex;gap:.6rem;align-items:center;font-size:.85rem;color:#444;flex-wrap:wrap}
.note{flex:1;min-width:14rem;padding:.25rem .4rem;border:1px solid #ccc;border-radius:4px}
.saved{color:#2a7;font-size:.75rem;min-width:3.5rem}.count{font-size:.85rem;color:#666}
.stats,.isolates{color:#888;font-size:.75rem}.totals{font-size:.8rem;color:#666}
.src{margin:.3rem 0;padding:.4rem .6rem;border-radius:6px;font-size:.85rem;white-space:pre-wrap;word-break:break-word}
.src del{background:#ffd9d9;color:#a11;text-decoration:line-through;border-radius:3px}
.src ins{background:#d2f5d2;color:#0a7a33;text-decoration:none;border-radius:3px}
.src.stale{background:#fff3cd;color:#8a5a00;border:1px solid #f0dcb8}
summary{cursor:pointer;font-size:.85rem;color:#444;padding:.15rem 0}
li.done summary{color:#0a7a33}details[open] summary{margin-bottom:.4rem}
.original{color:#8a5a00;background:#fdf6ec;border:1px solid #f0dcb8}
.payload{color:#0b4f9e;background:#eef4fd;border:1px solid #cfe0f7}
.channel{margin:.3rem 0}.channel audio{width:100%}.channel img{max-width:100%;border:1px solid #ddd;border-radius:6px}
.variant-column{margin:.3rem 0;padding:.4rem .6rem;border:1px solid #e4e4e4;border-radius:6px}
.variant{display:inline-block;margin-right:.4rem;padding:0 .35rem;border-radius:3px;background:#eef4fd;color:#0b4f9e;font-size:.7rem}
.next{margin:1.8rem 0;padding:.9rem 1.1rem;border:2px solid #e0a800;border-radius:8px;font-size:1rem;font-weight:600;color:#7a5b00;background:#fff8e6}
.routes{margin:1rem 0;padding:.6rem .9rem;border:1px solid #ddd;border-radius:8px;font-size:.85rem;color:#444}
.routes code{color:#0b4f9e}`;

/** The client script: persisted state, save-on-change, verified-row collapse, counts. */
const CLIENT_SCRIPT = `
const state = window.__STATE || {};
const items = Array.from(document.querySelectorAll('li.item'));
const count = document.querySelector('.count');
const render = () => {
  const done = items.filter((li) => state[li.dataset.name] && state[li.dataset.name].status === 'ok').length;
  count.textContent = done + ' of ' + items.length + ' verified';
};
const collapse = (li, entry) => {
  const details = li.querySelector('details');
  li.classList.toggle('done', entry !== undefined && entry.status === 'ok');
  if (details) {
    details.open = !(entry !== undefined && entry.status === 'ok');
  }
};
const save = async (li) => {
  const name = li.dataset.name;
  const ok = li.querySelector('input.ok');
  const note = li.querySelector('input.note');
  const saved = li.querySelector('.saved');
  const body = { name: name, status: ok.checked ? 'ok' : 'fix', note: ok.checked ? '' : note.value };
  const response = await fetch('/save', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    saved.textContent = 'not saved';
    return;
  }
  const entry = await response.json();
  state[name] = entry;
  collapse(li, entry);
  render();
  saved.textContent = 'saved';
};
items.forEach((li) => {
  const entry = state[li.dataset.name];
  collapse(li, entry);
  if (entry !== undefined && entry.note !== undefined) {
    const note = li.querySelector('input.note');
    if (note) {
      note.value = entry.note;
    }
  }
  li.querySelectorAll('input.ok, input.note').forEach((input) => {
    input.addEventListener('change', () => save(li));
  });
});
render();
`;

/** Decodes one `/artifact/<name>[/<variant>]` path into its item and variant names. */
const artifactRoute = (pathname: string): Route => {
  const raw = pathname.slice(ARTIFACT_PREFIX.length);
  if (raw.length === 0) {
    return { kind: 'notFound' };
  }
  let path = raw;
  try {
    path = decodeURIComponent(raw);
  } catch {
    return { kind: 'notFound' };
  }
  const slash = path.indexOf('/');
  if (slash < 0) {
    return { kind: 'artifact', name: path, variant: '' };
  }
  return { kind: 'artifact', name: path.slice(0, slash), variant: path.slice(slash + 1) };
};

/** Normalizes one verdict: a verified row drops its note, a defect row keeps it. */
const entryFor = (status: string, note: string): ReviewEntry =>
  status === 'ok' ? { note: '', status: 'ok' } : { note, status: 'fix' };

/** The landing page for a session that registered routes but no item manifest. */
const indexHtml = (routes: readonly ReviewRoute[], context: ReviewRequestContext): string => {
  const lines = routes
    .map((route) => `<li><code>${escapeText(route.method)} ${escapeText(route.path)}</code></li>`)
    .join('');
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Session ${escapeText(context.sessionId)}</title>
<style>${PAGE_STYLE}</style></head>
<body><h1>Session ${escapeText(context.sessionId)}</h1>
<p class="next">Tell the agent to stop the server when you are done reviewing.</p>
 <p>Port ${String(context.port)} serves these routes:</p>
<ul class="routes">${lines}</ul>
<p class="next">Tell the agent to stop the server when you are done reviewing.</p>
</body></html>`;
};

/** Decodes one `/prefix/<name>` path back into the declared item name. */
const namedRoute = (pathname: string, prefix: string, kind: 'reference'): Route => {
  const raw = pathname.slice(prefix.length);
  if (raw.length === 0) {
    return { kind: 'notFound' };
  }
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    return { kind: 'notFound' };
  }
  return { kind, name };
};

/** Renders the whole surface for one request, re-reading payloads and state so nothing is stale. */
const pageHtml = async (
  manifest: TriageManifest,
  payloads: ReadonlyMap<string, ReadonlyMap<string, string | null>>,
  state: ReviewState,
  routes: readonly ReviewRoute[],
): Promise<string> => {
  const groups = manifest.groups
    .map((group) => groupHtml(group, manifest, payloads, state))
    .join('');
  const references = await referencesHtml(manifest);
  const routeLines = routes
    .map((route) => `<li><code>${escapeText(route.method)} ${escapeText(route.path)}</code></li>`)
    .join('');
  const routeBlock =
    routeLines.length > 0
      ? `<div class="routes">This session also serves:<ul>${routeLines}</ul></div>`
      : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeText(manifest.title ?? 'Review surface')}</title>
<style>${PAGE_STYLE}</style></head>
<body><h1>${escapeText(manifest.title ?? 'Review surface')}</h1>
<p class="count"></p>${totalsLine(manifest)}
<p class="next">Tell the agent to stop the server when you are done reviewing.</p>
 <p class="legend">Every row shows the exact payload the generator recorded, never a recomputation. Mark a row correct and it collapses; add a note to explain a defect.</p>
${groups}${references}${routeBlock}
<p class="next">Tell the agent to stop the server when you are done reviewing.</p>
<script>window.__STATE = ${injectedJson(state)};window.__EXT = ${injectedJson(
    artifactExtensions(manifest),
  )};</script>
<script>${CLIENT_SCRIPT}</script>
</body></html>`;
};

/** The deterministic port a session id names, before collision avoidance. */
export const portForSession = (
  sessionId: string,
  base: number = DEFAULT_PORT_BASE,
  span: number = DEFAULT_PORT_SPAN,
): number => {
  const digest = createHash('sha256').update(`triage-session:${sessionId}`).digest();
  const offset = digest.readUInt32BE(0) % span;
  return base + offset;
};

/** Maps one request onto its route; unknown methods and paths are not found. */
export const routeOf = (request: Request, url: URL): Route => {
  const path = url.pathname;
  if (request.method === 'POST' && path === '/save') {
    return { kind: 'save' };
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return { kind: 'notFound' };
  }
  if (path === '/' || path === '/index.html') {
    return { kind: 'page' };
  }
  if (path === '/state') {
    return { kind: 'state' };
  }
  if (path.startsWith(ARTIFACT_PREFIX)) {
    return artifactRoute(path);
  }
  if (path.startsWith(REFERENCE_PREFIX)) {
    return namedRoute(path, REFERENCE_PREFIX, 'reference');
  }
  return { kind: 'notFound' };
};

/** Reads one string field from a parsed JSON body, or null when it is absent or not a string. */
const stringField = (body: unknown, key: string): string | null => {
  if (typeof body !== 'object' || body === null) {
    return null;
  }
  const value = (body as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : null;
};

/** Text response helper, kept explicit so every route returns a real Response. */
const textResponse = (body: string, status: number): Response =>
  new Response(body, { headers: { 'content-type': 'text/plain; charset=utf-8' }, status });

const badRequest = (message: string): Response => textResponse(message, 400);

const notFound = (message: string): Response => textResponse(message, 404);

/** The routes of the sessions this process started, keyed by session key. */
const runningSessions = new Map<string, ReviewServerHandle>();

/** Dispatches one request: the session's own routes first, then the built-in surface. */
const dispatch = (
  request: Request,
  handlers: ReturnType<typeof surfaceHandlers>,
): Response | Promise<Response> => {
  const custom = handlers.routeFor(request);
  if (custom !== undefined) {
    return custom;
  }
  const route = routeOf(request, new URL(request.url));
  switch (route.kind) {
    case 'artifact':
      return handlers.artifactResponse(route.name, route.variant, request.headers.get('range'));
    case 'page':
      return handlers.pageResponse();
    case 'reference':
      return handlers.referenceResponse(route.name);
    case 'save':
      return handlers.saveResponse(request);
    case 'state':
      return handlers.stateResponse();
    default:
      return notFound('Not found');
  }
};

/** Registers one session handle in this process, replacing any earlier handle for that key. */
/** Binds one listener on the preferred port, or an ephemeral port when it is taken. */
const listen = async (
  preferredPort: number,
  fetch: (request: Request) => Response | Promise<Response>,
): Promise<{ port: number; stop: () => void }> => {
  const start = (port: number): { readonly port: number; readonly stop: () => void } => {
    const server = Bun.serve({ fetch, hostname: '127.0.0.1', idleTimeout: 255, port });
    return {
      port: server.port ?? port,
      stop: () => {
        void server.stop(true);
      },
    };
  };
  try {
    return start(preferredPort);
  } catch {
    return start(0);
  }
};

/** Stops this process's listener for one session key, if it started one. */
const stopOwnSession = (sessionKey: string): void => {
  const handle = runningSessions.get(sessionKey);
  if (handle !== undefined) {
    runningSessions.delete(sessionKey);
    handle.stop();
  }
};

/** The handle for joining a listener another process owns for this session. */
const joinedHandle = (
  sessionFile: string,
  sessionId: string,
  inherited: ReviewSessionEntry,
): ReviewServerHandle => ({
  addRoute: () => undefined,
  bound: false,
  port: inherited.port,
  routes: [],
  sessionFile,
  sessionId,
  stateFile: inherited.stateFile,
  stop: () => {
    void stopReviewSession(sessionFile);
    stopOwnSession(sessionKeyOf({ TRIAGE_REVIEW_SESSION: sessionId }));
  },
  url: inherited.url,
});

/** Closes the listener, drops this process session record, and releases the registry slot. */
const lifecycleStop = (input: LifecycleStopInput): (() => void) => {
  let stopped = false;
  return (): void => {
    if (stopped) {
      return;
    }
    stopped = true;
    input.listener.stop();
    stopOwnSession(input.sessionKey);
    void releaseReviewSession(input.sessionFile, {
      pid: process.pid,
      port: input.listener.port,
      startedAt: new Date().toISOString(),
      stateFile: input.options.stateFile,
      url: `http://127.0.0.1:${input.listener.port}`,
    });
  };
};

/** Resolves the window end: an open side runs to the last byte; otherwise the parsed bound. */
const windowEnd = (size: number, startText: string, endText: string): number => {
  if (startText.length === 0 || endText.length === 0) {
    return size - 1;
  }
  return Math.min(Number.parseInt(endText, 10), size - 1);
};

/** Resolves the window start: a suffix seeks the last N bytes; otherwise the parsed offset. */
const windowStart = (size: number, startText: string, endText: string): number => {
  if (startText.length > 0) {
    return Number.parseInt(startText, 10);
  }
  return endText.length === 0 ? 0 : Math.max(0, size - Number.parseInt(endText, 10));
};

/** The byte window one Range header asks for, or undefined when the whole body answers. */
const byteWindow = (
  size: number,
  range: string | null | undefined,
): { readonly end: number; readonly start: number } | undefined => {
  const bounds = /^bytes=(\d*)-(\d*)$/u.exec(range ?? '');
  if (bounds === null) {
    return undefined;
  }
  const startText = bounds[1] ?? '';
  const endText = bounds[2] ?? '';
  // A player seeks by asking for a byte window; answering 200 with the whole body is what
  // makes a long track un-scrubbable (the element falls back to its buffered position).
  const start = windowStart(size, startText, endText);
  const end = windowEnd(size, startText, endText);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) {
    return undefined;
  }
  return { end, start };
};

/** The built-in handlers for one surface: artifact, page, reference, save, and state. */
const surfaceHandlers = (deps: SurfaceDeps) => {
  const itemsFor = (): ReadonlyMap<string, TriageManifest['items'][string]> | undefined =>
    deps.manifest === undefined
      ? undefined
      : new Map(Object.values(deps.manifest.items).map((item) => [item.name, item]));
  const references =
    deps.manifest === undefined
      ? new Map<string, TriageReference>()
      : new Map((deps.manifest.references ?? []).map((entry) => [entry.name, entry]));

  const fileResponse = async (
    path: string,
    type: string,
    label: string,
    range?: string | null,
  ): Promise<Response> => {
    try {
      const info = await stat(path);
      if (!info.isFile()) {
        return notFound(`Not a file: ${path}`);
      }
      const file = Bun.file(path);
      const size = file.size;
      const headers: Record<string, string> = { 'accept-ranges': 'bytes', 'content-type': type };
      const window = byteWindow(size, range);
      if (window !== undefined) {
        return new Response(file.slice(window.start, window.end + 1), {
          headers: {
            ...headers,
            'content-length': String(window.end - window.start + 1),
            'content-range': `bytes ${window.start}-${window.end}/${size}`,
          },
          status: 206,
        });
      }
      return new Response(file, { headers });
    } catch {
      return notFound(`Unreadable ${label}: ${path}`);
    }
  };

  const artifactResponse = async (
    name: string,
    variant: string,
    range?: string | null,
  ): Promise<Response> => {
    const item = itemsFor()?.get(name);
    if (item === undefined) {
      return notFound(`Unknown item: ${name}`);
    }
    const found = variantsOf(item).find((entry) => entry.name === variant);
    if (found === undefined) {
      return notFound(`Unknown variant ${variant} of item ${name}`);
    }
    const type =
      ARTIFACT_TYPES[extname(found.artifact).toLowerCase()] ?? 'application/octet-stream';
    return fileResponse(found.artifact, type, 'artifact', range);
  };

  const referenceResponse = async (name: string): Promise<Response> => {
    const reference = references.get(name);
    if (reference === undefined) {
      return notFound(`Unknown reference: ${name}`);
    }
    const verification = await verifyReferenceCopy(reference.path, reference.source);
    if (!verification.identical) {
      return notFound(`Reference ${name} is not verified identical; refusing to serve it.`);
    }
    return fileResponse(reference.path, 'application/octet-stream', 'reference');
  };

  const saveResponse = async (request: Request): Promise<Response> => {
    let parsed: unknown;
    try {
      parsed = await request.json();
    } catch {
      return badRequest('Body must be JSON.');
    }
    const name = stringField(parsed, 'name');
    if (name === null || itemsFor()?.has(name) !== true) {
      return badRequest(`Unknown item: ${String(name)}`);
    }
    const status = stringField(parsed, 'status');
    if (status !== 'ok' && status !== 'fix') {
      return badRequest('Status must be "ok" or "fix".');
    }
    const entry = entryFor(status, stringField(parsed, 'note') ?? '');
    const state = await loadReviewState(deps.stateFile);
    await saveReviewState(deps.stateFile, { ...state, [name]: entry });
    return Response.json(entry);
  };

  const stateResponse = async (): Promise<Response> =>
    Response.json(await loadReviewState(deps.stateFile));

  const pageResponse = async (): Promise<Response> => {
    if (deps.manifest === undefined) {
      return new Response(indexHtml(deps.routes, deps.context), {
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
    const payloads = await payloadsFor(deps.manifest);
    const state = await loadReviewState(deps.stateFile);
    return new Response(await pageHtml(deps.manifest, payloads, state, deps.routes), {
      headers: { 'content-type': 'text/html; charset=utf-8' },
    });
  };

  const routeFor = (request: Request): Response | Promise<Response> | undefined => {
    const url = new URL(request.url);
    const match = deps.routes.find(
      (route) =>
        route.method.toUpperCase() === request.method.toUpperCase() && route.path === url.pathname,
    );
    return match?.handler(request, {
      port: deps.context.port,
      sessionId: deps.context.sessionId,
    });
  };

  return {
    artifactResponse,
    pageResponse,
    referenceResponse,
    routeFor,
    saveResponse,
    stateResponse,
  };
};

/** Serves the review surface until the returned handle stops it, one port per session. */
export const startReviewServer = async (
  options: ReviewServerOptions,
): Promise<ReviewServerHandle> => {
  const sessionKey = sessionKeyOf({ TRIAGE_REVIEW_SESSION: options.sessionId });
  const sessionFile = options.sessionFile ?? reviewSessionPath(sessionKey);
  const isAlive = options.isAlive ?? processIsAlive;
  const existing = runningSessions.get(sessionKey);
  if (existing !== undefined) {
    return existing;
  }
  const inherited = await readReviewSession(sessionFile, isAlive);
  if (inherited !== null && inherited.pid !== process.pid) {
    return joinedHandle(sessionFile, options.sessionId, inherited);
  }
  const preferredPort = options.port ?? inherited?.port ?? portForSession(options.sessionId);
  const mutableContext = { port: preferredPort, sessionId: options.sessionId };
  const routes: ReviewRoute[] = [...(options.routes ?? [])];
  const handlers = surfaceHandlers({
    context: mutableContext,
    manifest: options.manifest,
    routes,
    stateFile: options.stateFile,
  });
  const listener = await listen(preferredPort, (request) => {
    noteActivity();
    return dispatch(request, handlers);
  });
  const stop = lifecycleStop({ listener, options, sessionFile, sessionKey });
  // Idle means "no request since the window opened", so the window restarts on every request and a
  // session under active review never dies mid-flight. A zero window is the documented explicit
  // disable: the caller owns the stop, and it still stops this listener when it calls stop().
  const idleWindowMs = options.idleShutdownMs ?? DEFAULT_IDLE_SHUTDOWN_MS;
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  const noteActivity = (): void => {
    if (idleWindowMs <= 0) {
      return;
    }
    clearTimeout(idleTimer);
    idleTimer = setTimeout(stop, idleWindowMs);
    idleTimer.unref();
  };
  noteActivity();
  const handle: ReviewServerHandle = {
    addRoute: (route: ReviewRoute) => {
      routes.push(route);
    },
    bound: true,
    port: listener.port,
    routes,
    sessionFile,
    sessionId: options.sessionId,
    stateFile: options.stateFile,
    stop,
    url: `http://127.0.0.1:${listener.port}`,
  };
  runningSessions.set(sessionKey, handle);
  mutableContext.port = listener.port;
  return handle;
};
