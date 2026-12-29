import { describe, expect, test } from 'bun:test';
import * as fc from 'fast-check';
import {
  artifactExtensions,
  DEFAULT_PORT_BASE,
  DEFAULT_PORT_SPAN,
  portForSession,
  routeOf,
  variantsOf,
} from '../../../scripts/review/server.js';

const word = fc.stringMatching(/^[a-z]{1,8}$/u);
describe('review server properties', () => {
  test('portForSession is deterministic and within the base and span', async () => {
    await fc.assert(
      fc.property(fc.string(), (id) => {
        const port = portForSession(id);
        expect(portForSession(id)).toBe(port);
        expect(port).toBeGreaterThanOrEqual(DEFAULT_PORT_BASE);
        expect(port).toBeLessThan(DEFAULT_PORT_BASE + DEFAULT_PORT_SPAN);
      }),
    );
  });
  test('routeOf is total over any path and method', async () => {
    await fc.assert(
      fc.property(
        fc.constantFrom('GET', 'HEAD', 'POST', 'PUT', 'DELETE'),
        word,
        (method, segment) => {
          const route = routeOf(
            new Request(`http://host.test/${segment}`, { method }),
            new URL(`http://host.test/${segment}`),
          );
          expect(typeof route.kind).toBe('string');
        },
      ),
    );
  });
  test('variantsOf yields the single artifact when no variants are declared', async () => {
    await fc.assert(
      fc.property(word, word, (artifact, original) =>
        expect(variantsOf({ artifact, original } as never)).toEqual([
          { artifact, name: '', original },
        ]),
      ),
    );
  });
  test('artifactExtensions has one entry per item name', async () => {
    await fc.assert(
      fc.property(fc.uniqueArray(word), (names) => {
        const items = Object.fromEntries(
          names.map((name) => [name, { artifact: `${name}.PNG`, name }]),
        );
        const extensions = artifactExtensions({ groups: [], items } as never);
        expect(Object.keys(extensions).sort()).toEqual([...names].sort());
        expect(Object.values(extensions).every((extension) => extension === '.png')).toBe(true);
      }),
    );
  });
});
