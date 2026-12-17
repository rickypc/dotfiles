import { mock } from 'bun:test';
import * as realFs from 'node:fs/promises';

// The one shared filesystem boundary of this suite. Every carved test file imports this module
// before its system under test, so `node:fs/promises` keeps exactly one stat/readdir mock
// instance no matter which file the runner loads first.
const statMock = mock(realFs.stat);
const readdirMock = mock(realFs.readdir);

mock.module('node:fs/promises', () => ({ ...realFs, readdir: readdirMock, stat: statMock }));

export { readdirMock, realFs, statMock };
