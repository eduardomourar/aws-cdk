import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { synthesize, list } from '../src/synth.mjs';
import { init } from '../src/init.mjs';
import { startMockCloudFormation } from './mock-cfn-server.mjs';
import awsCdkLibPackageJson from 'aws-cdk-lib/package.json' with { type: 'json' };
import generatedInitTemplates from '../dist/init-templates.generated.json' with { type: 'json' };

const run = promisify(execFile);
const componentPath = fileURLToPath(new URL('../dist/aws-cdk.wasm', import.meta.url));

// wasmtime's `--invoke` renders a component-model `string` value as a
// quoted literal using Rust `Debug`-style escaping — `\\`, `\"`, `\n`,
// `\t`, `\r`, and `\u{XXXX}` (curly braces, variable-width hex) for other
// scalar values. That `\u{XXXX}` form isn't valid JSON (which only allows
// fixed-width `\uXXXX`, no braces), so it can't be unescaped with
// `JSON.parse` the way plain `\"`/`\\`/`\n` coincidentally can — this
// surfaced for real scaffolding a `csharp` project, whose `.sln`/`.cs`
// files start with a UTF-8 BOM (`\u{feff}`).
function unescapeWasmtimeString(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] !== '\\') {
      out += raw[i];
      continue;
    }
    const esc = raw[++i];
    switch (esc) {
      case 'n': out += '\n'; break;
      case 't': out += '\t'; break;
      case 'r': out += '\r'; break;
      case '0': out += '\0'; break;
      case '\\': out += '\\'; break;
      case '"': out += '"'; break;
      case "'": out += "'"; break;
      case 'u': {
        assert(raw[i + 1] === '{', `expected '{' after \\u in: ${raw}`);
        let hex = '';
        i += 2;
        while (raw[i] !== '}') {
          hex += raw[i];
          i += 1;
        }
        out += String.fromCodePoint(Number.parseInt(hex, 16));
        break;
      }
      default:
        throw new Error(`unrecognized escape \\${esc} in wasmtime --invoke output`);
    }
  }
  return out;
}

// Every export returns WIT `result<string, string>`, not a plain `string`:
// a JS exception escaping a plain-`string` export aborts the whole guest
// with an opaque `unreachable` trap instead of a catchable error (see
// `src/aws-cdk-entry.mjs`). wasmtime's `--invoke` prints that result as
// `ok("...")` or `err("...")`.
function unwrapResult(stdout) {
  const trimmed = stdout.trim();
  const match = trimmed.match(/^(ok|err)\((.*)\)$/s);
  assert(match, `expected an ok(...)/err(...) result, got: ${trimmed}`);
  const [, tag, quoted] = match;
  const body = quoted.trim();
  assert(body.startsWith('"') && body.endsWith('"'), `expected a quoted string payload, got: ${body}`);
  return { ok: tag === 'ok', message: unescapeWasmtimeString(body.slice(1, -1)) };
}

// `synth.mjs`/`init.mjs` write through `wasi:filesystem` now (see
// `src/shims/fs-wasi-core.mjs`), not an in-memory shim, so every invocation
// needs a real preopen mounted at the guest's `/tmp`.
async function wasmtimeArgs(env, invokeExpr) {
  const hostTmp = await mkdtemp(join(tmpdir(), 'aws-cdk-wasmtime-'));
  const envArgs = Object.keys(env).flatMap((name) => ['--env', name]);
  const args = [
    'run',
    '-S', 'http=y',
    '-S', 'inherit-network=y',
    '--dir', `${hostTmp}::/tmp`,
    ...envArgs,
    '--invoke', invokeExpr,
    componentPath,
  ];
  return { args, hostTmp };
}

async function invoke(exportName, env = {}, invokeArgs = '') {
  const { args, hostTmp } = await wasmtimeArgs(env, `${exportName}(${invokeArgs})`);
  try {
    const { stdout } = await run('wasmtime', args, { env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024 });
    const { ok, message } = unwrapResult(stdout);
    if (!ok) {
      throw new Error(`${exportName} returned err: ${message}`);
    }
    // Mirrors `asResult` in `src/aws-cdk-entry.mjs`: most exports' success
    // payload is JSON (an object/array), but `version`'s is a plain string
    // returned as-is, not JSON-quoted — so it isn't valid JSON to parse.
    try {
      return JSON.parse(message);
    } catch {
      return message;
    }
  } finally {
    await rm(hostTmp, { recursive: true, force: true });
  }
}

async function invokeExpectingError(exportName, env = {}, invokeArgs = '') {
  const { args, hostTmp } = await wasmtimeArgs(env, `${exportName}(${invokeArgs})`);
  try {
    const { stdout } = await run('wasmtime', args, { env: { ...process.env, ...env }, maxBuffer: 16 * 1024 * 1024 });
    const { ok, message } = unwrapResult(stdout);
    assert.equal(ok, false, `expected ${exportName} to return err, got ok: ${message}`);
    return message;
  } finally {
    await rm(hostTmp, { recursive: true, force: true });
  }
}

// `synthesize`/`list-stacks` take the same `stack-name: option<string>`
// `cdk synth`/`cdk ls`'s `STACKS..` positional selects in the real CLI;
// this app only ever has the one fixed stack (see `src/synth.mjs`), so a
// selector either matches it or produces the same "no such stack" error
// the real CDK library would for any other mismatched name.
const expectedSynth = await synthesize();
const actualSynth = await invoke('synthesize', {}, 'none');
assert.deepEqual(actualSynth, expectedSynth);
console.log('synthesize matches the Node.js reference synthesis');

const actualSynthByName = await invoke('synthesize', {}, 'some("CdkTsWorkshopStack")');
assert.deepEqual(actualSynthByName, expectedSynth);
console.log('synthesize with a matching stack-name selector matches the Node.js reference synthesis');

const synthUnknownStackError = await invokeExpectingError('synthesize', {}, 'some("Bogus")');
assert.match(synthUnknownStackError, /Unable to find stack/);
console.log('synthesize with an unknown stack-name selector returns a graceful err(...):', synthUnknownStackError);

const expectedStacks = await list();
const actualStacks = await invoke('list-stacks', {}, 'none');
assert.deepEqual(actualStacks, expectedStacks);
console.log('list-stacks matches the Node.js reference stack list');

const actualStacksByName = await invoke('list-stacks', {}, 'some("CdkTsWorkshopStack")');
assert.deepEqual(actualStacksByName, expectedStacks);
console.log('list-stacks with a matching stack-name selector matches the Node.js reference stack list');

const listUnknownStackError = await invokeExpectingError('list-stacks', {}, 'some("Bogus")');
assert.match(listUnknownStackError, /no stack found matching/);
console.log('list-stacks with an unknown stack-name selector returns a graceful err(...):', listUnknownStackError);

// `init()` writes its scaffolded files to `cwd` for real (see `src/init.mjs`);
// called directly here under plain Node, that's a scratch dir we clean up
// ourselves, not the `wasmtime`-mounted `/tmp` the component below writes to.
// The WIT `init` export takes three `option<string>` params (`template-type`,
// `language`, `project-name`); wasmtime's `--invoke` needs an explicit
// `none`/`some(...)` for each, even when relying on `init.mjs`'s own
// defaults. Exercises every template-type/language combination
// `generate-init-templates.mjs` found under the installed `aws-cdk`
// package, not a fixed list, so this automatically covers any the real CLI
// adds later.
for (const [templateType, languages] of Object.entries(generatedInitTemplates.templates)) {
  for (const language of Object.keys(languages)) {
    const initScratchDir = await mkdtemp(join(tmpdir(), 'aws-cdk-init-reference-'));
    const expectedInit = await init({ cwd: initScratchDir, templateType, language });
    await rm(initScratchDir, { recursive: true, force: true });
    const actualInit = await invoke('init', {}, `some("${templateType}"), some("${language}"), none`);
    assert.deepEqual(actualInit, expectedInit);
    console.log(`init matches the Node.js reference cdk init ${templateType} --language ${language} scaffold`);
  }
}

const unsupportedLanguageError = await invokeExpectingError('init', {}, 'some("lib"), some("python"), none');
assert.match(unsupportedLanguageError, /language is not supported for/);
console.log('init with an unsupported template-type/language combination returns a graceful err(...):', unsupportedLanguageError);

const actualVersion = await invoke('version');
assert.equal(actualVersion, awsCdkLibPackageJson.version);
console.log('version matches the aws-cdk-lib dependency version:', actualVersion);

const missingEndpointError = await invokeExpectingError('deploy', {}, 'none');
assert.equal(missingEndpointError, 'CFN_ENDPOINT must be set to the CloudFormation-compatible endpoint to use');
console.log('deploy with no CFN_ENDPOINT returns a graceful err(...), not an unreachable trap');

const mock = await startMockCloudFormation();
try {
  // `bootstrap` takes `toolkit-stack-name: option<string>`, mirroring the
  // real CLI's `--toolkit-stack-name`: deploys the bootstrap stack under a
  // name other than the default `CDKToolkit`.
  const customBootstrapResult = await invoke('bootstrap', { CFN_ENDPOINT: mock.url }, 'some("MyToolkit")');
  assert.equal(customBootstrapResult.stackName, 'MyToolkit');
  assert.equal(customBootstrapResult.stackStatus, 'CREATE_COMPLETE');
  console.log('bootstrap with a custom toolkit-stack-name created that stack instead of CDKToolkit:', customBootstrapResult);

  const bootstrapResult = await invoke('bootstrap', { CFN_ENDPOINT: mock.url }, 'none');
  assert.equal(bootstrapResult.stackName, 'CDKToolkit');
  assert.equal(bootstrapResult.changeSetStatus, 'CREATE_COMPLETE');
  assert.equal(bootstrapResult.stackStatus, 'CREATE_COMPLETE');
  assert.equal(bootstrapResult.resourceCount, 14);
  console.log('bootstrap created the CDKToolkit stack on the mock CloudFormation endpoint:', bootstrapResult);

  // `deploy`/`diff`/`destroy` take the same `stack-name: option<string>`
  // selector as `synthesize`/`list-stacks` above.
  const deployUnknownStackError = await invokeExpectingError('deploy', { CFN_ENDPOINT: mock.url }, 'some("Bogus")');
  assert.match(deployUnknownStackError, /Unable to find stack/);
  console.log('deploy with an unknown stack-name selector returns a graceful err(...):', deployUnknownStackError);

  const diffBeforeDeploy = await invoke('diff', { CFN_ENDPOINT: mock.url }, 'some("CdkTsWorkshopStack")');
  assert.equal(diffBeforeDeploy.stackName, 'CdkTsWorkshopStack');
  assert.equal(diffBeforeDeploy.hasChanges, true);
  assert.equal(diffBeforeDeploy.adds.length, 4);
  assert.deepEqual(diffBeforeDeploy.removes, []);
  console.log('diff on a non-existent stack reports every resource as an add:', diffBeforeDeploy);

  const deployResult = await invoke('deploy', { CFN_ENDPOINT: mock.url }, 'none');
  assert.equal(deployResult.stackName, 'CdkTsWorkshopStack');
  assert.equal(deployResult.changeSetStatus, 'CREATE_COMPLETE');
  assert.equal(deployResult.stackStatus, 'CREATE_COMPLETE');
  assert.equal(deployResult.resourceCount, 4);
  console.log('deploy created the stack on the mock CloudFormation endpoint:', deployResult);

  const diffAfterDeploy = await invoke('diff', { CFN_ENDPOINT: mock.url }, 'none');
  assert.equal(diffAfterDeploy.hasChanges, false);
  console.log('diff after deploy reports no changes:', diffAfterDeploy);

  const destroyUnknownStackError = await invokeExpectingError('destroy', { CFN_ENDPOINT: mock.url }, 'some("Bogus")');
  assert.match(destroyUnknownStackError, /Unable to find stack/);
  console.log('destroy with an unknown stack-name selector returns a graceful err(...):', destroyUnknownStackError);

  const destroyResult = await invoke('destroy', { CFN_ENDPOINT: mock.url }, 'some("CdkTsWorkshopStack")');
  assert.equal(destroyResult.stackName, 'CdkTsWorkshopStack');
  assert.equal(destroyResult.stackStatus, 'DELETE_COMPLETE');
  console.log('destroy removed the stack from the mock CloudFormation endpoint:', destroyResult);

  const diffAfterDestroy = await invoke('diff', { CFN_ENDPOINT: mock.url }, 'none');
  assert.equal(diffAfterDestroy.hasChanges, true);
  assert.equal(diffAfterDestroy.adds.length, 4);
  console.log('diff after destroy again reports every resource as an add:', diffAfterDestroy);
} finally {
  await mock.stop();
}
