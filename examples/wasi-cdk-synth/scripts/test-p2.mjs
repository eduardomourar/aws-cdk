import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { synthesize } from '../src/synth.mjs';

const run = promisify(execFile);
const componentPath = fileURLToPath(new URL('../dist/synth.wasm', import.meta.url));

const expected = await synthesize();

const { stdout } = await run('wasmtime', [
  'run',
  '-S', 'http=y',
  '--invoke', 'synthesize()',
  componentPath,
], { maxBuffer: 16 * 1024 * 1024 });

const quoted = stdout.trim().replaceAll("\\'", "'");
assert(quoted.startsWith('"') && quoted.endsWith('"'), `expected a quoted string result, got: ${quoted}`);
const actual = JSON.parse(JSON.parse(quoted));

assert.deepEqual(actual, expected);
console.log('Preview 2 component output matches the Node.js reference synthesis');
