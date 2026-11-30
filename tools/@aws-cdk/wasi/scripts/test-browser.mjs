import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { WASIShim } from '@bytecodealliance/preview2-shim/instantiation';
import { synthesize, list } from '../src/synth.mjs';
import { init } from '../src/init.mjs';
import awsCdkLibPackageJson from 'aws-cdk-lib/package.json' with { type: 'json' };
import generatedInitTemplates from '../dist/init-templates.generated.json' with { type: 'json' };

const mockServerPath = fileURLToPath(new URL('./mock-cfn-server.mjs', import.meta.url));
const browserOutDirUrl = new URL('../dist/browser/', import.meta.url);
const browserEntryPath = fileURLToPath(new URL('aws-cdk.js', browserOutDirUrl));
const { instantiate } = await import(browserEntryPath);

// `build.mjs` transpiles with `instantiation: "async"`, so the component has
// no self-wiring convenience exports — only this low-level `instantiate()`.
// Each core Wasm module only needs compiling once; every instance below
// reuses the same compiled `WebAssembly.Module`s.
const coreModuleCache = new Map();
function getCoreModule(path) {
  if (!coreModuleCache.has(path)) {
    coreModuleCache.set(path, readFile(new URL(path, browserOutDirUrl)).then((bytes) => WebAssembly.compile(bytes)));
  }
  return coreModuleCache.get(path);
}

// `WASIShim`'s `sandbox` isolates env/preopens per instance (unlike the old
// `_addPreopen`/global-env model), so each test instance gets its own `/tmp`
// and `CFN_ENDPOINT` without needing a fresh process.
async function instantiateComponent(env = {}) {
  const hostTmp = await mkdtemp(join(tmpdir(), 'aws-cdk-browser-'));
  const shim = new WASIShim({ sandbox: { preopens: { '/tmp': hostTmp }, env, enableNetwork: true } });
  // `dist/browser/aws-cdk.js` destructures `imports["wasi:cli/environment"]`
  // etc. with no version suffix (the `@0.2.12`/`@0.2.10` suffixes in
  // `dist/browser/aws-cdk.d.ts`'s `ImportObject` type describe the WIT
  // interfaces, not these runtime object keys), so no `asVersion` is passed.
  const importObject = shim.getImportObject();
  return instantiate(getCoreModule, importObject);
}

{
  const root = await instantiateComponent();
  // `root.deploy()` throws synchronously here rather than returning a
  // rejected promise, so `assert.rejects` (which only catches async
  // rejection) doesn't apply. Not disposed via `root._util.stop()`: an
  // aborted `deploy()` leaves a dangling poll resource that `stop()` then
  // refuses to drop, which isn't a problem the process exiting won't also
  // resolve.
  assert.throws(
    () => root.deploy(),
    (error) => error.message === 'CFN_ENDPOINT must be set to the CloudFormation-compatible endpoint to use',
  );
  console.log('deploy with no CFN_ENDPOINT (browser glue code, no wasmtime) throws a ComponentError, not a crash');
}

// The transpiled component's sync/jspi WASI calls block this process's main
// thread while they run, so the mock CloudFormation server has to live in
// its own process — hosting it in-process would deadlock the request
// against the server's own blocked event loop.
const mockServer = spawn('node', [mockServerPath], { stdio: ['ignore', 'pipe', 'inherit'] });
const [mockUrl] = await once(createInterface({ input: mockServer.stdout }), 'line');

try {
  const root = await instantiateComponent({ CFN_ENDPOINT: mockUrl });

  // `synthesize`/`listStacks` take the same `stack-name: option<string>`
  // `cdk synth`/`cdk ls`'s `STACKS..` positional selects in the real CLI.
  const expectedSynth = await synthesize();
  const actualSynth = JSON.parse(await root.synthesize());
  assert.deepEqual(actualSynth, expectedSynth);
  console.log('synthesize (browser glue code, no wasmtime) matches the Node.js reference synthesis');

  const actualSynthByName = JSON.parse(await root.synthesize('CdkTsWorkshopStack'));
  assert.deepEqual(actualSynthByName, expectedSynth);
  console.log('synthesize (browser glue code, no wasmtime) with a matching stack-name selector matches the Node.js reference synthesis');

  const expectedStacks = await list();
  const actualStacks = JSON.parse(await root.listStacks());
  assert.deepEqual(actualStacks, expectedStacks);
  console.log('listStacks (browser glue code, no wasmtime) matches the Node.js reference stack list');

  const actualStacksByName = JSON.parse(await root.listStacks('CdkTsWorkshopStack'));
  assert.deepEqual(actualStacksByName, expectedStacks);
  console.log('listStacks (browser glue code, no wasmtime) with a matching stack-name selector matches the Node.js reference stack list');

  // `init()` writes its scaffolded files to `cwd` for real (see
  // `src/init.mjs`); called directly here under plain Node, that's a
  // scratch dir we clean up ourselves, not the `WASIShim`-mounted `/tmp`
  // the component above writes to. The transpiled `root.init()` takes the
  // same three optional positional params (`template-type`, `language`,
  // `project-name`) as the WIT export; omitting them exercises
  // `init.mjs`'s own defaults. Exercises every template-type/language
  // combination `generate-init-templates.mjs` found under the installed
  // `aws-cdk` package, not a fixed list.
  for (const [templateType, languages] of Object.entries(generatedInitTemplates.templates)) {
    for (const language of Object.keys(languages)) {
      const initScratchDir = await mkdtemp(join(tmpdir(), 'aws-cdk-init-reference-'));
      const expectedInit = await init({ cwd: initScratchDir, templateType, language });
      await rm(initScratchDir, { recursive: true, force: true });
      const actualInit = JSON.parse(await root.init(templateType, language));
      assert.deepEqual(actualInit, expectedInit);
      console.log(`init (browser glue code, no wasmtime) matches the Node.js reference cdk init ${templateType} --language ${language} scaffold`);
    }
  }

  // Unlike the other exports, `version`'s success payload is a plain
  // string returned as-is by `asResult` (see `src/aws-cdk-entry.mjs`), not
  // JSON-quoted, so it needs no `JSON.parse` here.
  const actualVersion = await root.version();
  assert.equal(actualVersion, awsCdkLibPackageJson.version);
  console.log('version (browser glue code, no wasmtime) matches the aws-cdk-lib dependency version:', actualVersion);

  // `bootstrap` takes `toolkit-stack-name: option<string>`, mirroring the
  // real CLI's `--toolkit-stack-name`.
  const customBootstrapResult = JSON.parse(await root.bootstrap('MyToolkit'));
  assert.equal(customBootstrapResult.stackName, 'MyToolkit');
  assert.equal(customBootstrapResult.stackStatus, 'CREATE_COMPLETE');
  console.log('bootstrap (browser glue code, no wasmtime) with a custom toolkit-stack-name created that stack instead of CDKToolkit:', customBootstrapResult);

  const bootstrapResult = JSON.parse(await root.bootstrap());
  assert.equal(bootstrapResult.stackName, 'CDKToolkit');
  assert.equal(bootstrapResult.stackStatus, 'CREATE_COMPLETE');
  console.log('bootstrap (browser glue code, no wasmtime) created the CDKToolkit stack:', bootstrapResult);

  // `deploy`/`diff`/`destroy` take the same `stack-name: option<string>`
  // selector as `synthesize`/`listStacks` above.
  const deployResult = JSON.parse(await root.deploy('CdkTsWorkshopStack'));
  assert.equal(deployResult.stackName, 'CdkTsWorkshopStack');
  assert.equal(deployResult.stackStatus, 'CREATE_COMPLETE');
  console.log('deploy (browser glue code, no wasmtime) created the app stack:', deployResult);

  const diffResult = JSON.parse(await root.diff());
  assert.equal(diffResult.hasChanges, false);
  console.log('diff (browser glue code, no wasmtime) reports no changes after deploy:', diffResult);

  const destroyResult = JSON.parse(await root.destroy('CdkTsWorkshopStack'));
  assert.equal(destroyResult.stackStatus, 'DELETE_COMPLETE');
  console.log('destroy (browser glue code, no wasmtime) removed the app stack:', destroyResult);
} finally {
  mockServer.kill('SIGTERM');
}
