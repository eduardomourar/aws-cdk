import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { _addPreopen } from '@bytecodealliance/preview2-shim/filesystem';
import { synthesize, list } from '../src/synth.mjs';
import { init } from '../src/init.mjs';

const run = promisify(execFile);
const mockServerPath = fileURLToPath(new URL('./mock-cfn-server.mjs', import.meta.url));
const browserEntryPath = fileURLToPath(new URL('../dist/browser/aws-cdk.js', import.meta.url));

// `synth.mjs`/`init.mjs` write through `wasi:filesystem` now (see
// `src/shims/fs-wasi-core.mjs`), so preview2-shim needs a real preopen
// mounted at the guest's `/tmp`, the same as `--dir <host>::/tmp` does for
// wasmtime.
_addPreopen('/tmp', await mkdtemp(join(tmpdir(), 'aws-cdk-browser-')));

// `wasi:cli/environment` is snapshotted once per process (preview2-shim
// reads it when its cli shim module loads), so the "CFN_ENDPOINT unset"
// case needs its own fresh process rather than reusing this one.
const { stdout: errorCheckOutput } = await run('node', ['-e', `
  import('${browserEntryPath}').then(async (mod) => {
    try {
      await mod.deploy();
      console.log('UNEXPECTED_SUCCESS');
    } catch (error) {
      console.log(error.message);
    }
  });
`]);
assert.equal(
  errorCheckOutput.trim(),
  'CFN_ENDPOINT must be set to the CloudFormation-compatible endpoint to use',
);
console.log('deploy with no CFN_ENDPOINT (browser glue code, no wasmtime) throws a ComponentError, not a crash');

// The transpiled component's sync/jspi WASI calls block this process's main
// thread while they run, so the mock CloudFormation server has to live in
// its own process — hosting it in-process would deadlock the request
// against the server's own blocked event loop.
const mockServer = spawn('node', [mockServerPath], { stdio: ['ignore', 'pipe', 'inherit'] });
const [mockUrl] = await once(createInterface({ input: mockServer.stdout }), 'line');
// `wasi:cli/environment` is snapshotted when the component first reads it, so
// CFN_ENDPOINT must be set before importing, not merely before calling bootstrap.
process.env.CFN_ENDPOINT = mockUrl;

try {
  const mod = await import(browserEntryPath);

  const expectedSynth = await synthesize();
  const actualSynth = JSON.parse(await mod.synthesize());
  assert.deepEqual(actualSynth, expectedSynth);
  console.log('synthesize (browser glue code, no wasmtime) matches the Node.js reference synthesis');

  const expectedStacks = await list();
  const actualStacks = JSON.parse(await mod.listStacks());
  assert.deepEqual(actualStacks, expectedStacks);
  console.log('listStacks (browser glue code, no wasmtime) matches the Node.js reference stack list');

  const expectedInit = await init();
  const actualInit = JSON.parse(await mod.init());
  assert.deepEqual(actualInit, expectedInit);
  console.log('init (browser glue code, no wasmtime) matches the Node.js reference cdk init scaffold');

  const bootstrapResult = JSON.parse(await mod.bootstrap());
  assert.equal(bootstrapResult.stackName, 'CDKToolkit');
  assert.equal(bootstrapResult.stackStatus, 'CREATE_COMPLETE');
  console.log('bootstrap (browser glue code, no wasmtime) created the CDKToolkit stack:', bootstrapResult);

  const deployResult = JSON.parse(await mod.deploy());
  assert.equal(deployResult.stackName, 'CdkTsWorkshopStack');
  assert.equal(deployResult.stackStatus, 'CREATE_COMPLETE');
  console.log('deploy (browser glue code, no wasmtime) created the app stack:', deployResult);

  const diffResult = JSON.parse(await mod.diff());
  assert.equal(diffResult.hasChanges, false);
  console.log('diff (browser glue code, no wasmtime) reports no changes after deploy:', diffResult);

  const destroyResult = JSON.parse(await mod.destroy());
  assert.equal(destroyResult.stackStatus, 'DELETE_COMPLETE');
  console.log('destroy (browser glue code, no wasmtime) removed the app stack:', destroyResult);
} finally {
  mockServer.kill('SIGTERM');
}
