import { dirname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { componentWitMetadataForWorld } from '@bytecodealliance/jco-transpile';
import { componentize } from '@bytecodealliance/componentize-js';
import { transpile } from '@bytecodealliance/jco';
import { writeGeneratedInitTemplates } from './generate-init-templates.mjs';

// Must run before bundling: `src/init.mjs` imports the file this writes, so
// Rolldown needs it on disk before it can resolve that import. This is also
// what keeps `init`'s templates from going stale — see
// `generate-init-templates.mjs` for why.
await writeGeneratedInitTemplates();

// jco's own bundler (Rolldown-based, used internally by `jco componentize
// --bundle`) isn't part of its public API (see jco's package.json "exports" —
// only "." and "./component" are published). We import this internal module
// directly by resolved file path to reach it, which Node's package "exports"
// restriction does not block for non-bare-specifier imports. This is
// unsupported surface: it can break on any jco version bump. Tracked for an
// upstream ask in .agents/jco-node-builtin-overrides.md.
//
// `jcoDist` is derived from resolving jco's public entry point (via Node's
// own module resolution, through `import.meta.resolve`) rather than a
// relative `node_modules` path, since this is a yarn workspace package and
// `@bytecodealliance/jco` may be hoisted to a node_modules above this one.
const jcoDist = fileURLToPath(new URL('./', import.meta.resolve('@bytecodealliance/jco')));
const { bundleComponentSource } = await import(`${jcoDist}bundle.js`);
const { nodeBuiltinPlugin } = await import(`${jcoDist}node-builtins/index.js`);

const sourcePath = fileURLToPath(new URL('../src/aws-cdk-entry.mjs', import.meta.url));
const witPath = fileURLToPath(new URL('../wit/aws-cdk/', import.meta.url));
const worldName = 'browser-aws-cdk';
const fsShimPath = fileURLToPath(new URL('../src/shims/fs.mjs', import.meta.url));
const fsPromisesShimPath = fileURLToPath(new URL('../src/shims/fs-promises.mjs', import.meta.url));
const cryptoShimPath = fileURLToPath(new URL('../src/shims/crypto.mjs', import.meta.url));
const perfHooksShimPath = fileURLToPath(new URL('../src/shims/perf-hooks.mjs', import.meta.url));
const zlibShimPath = fileURLToPath(new URL('../src/shims/zlib.mjs', import.meta.url));
const streamShimPath = fileURLToPath(new URL('../src/shims/stream.mjs', import.meta.url));
const osShimPath = fileURLToPath(new URL('../src/shims/os.mjs', import.meta.url));
const constantsShimPath = fileURLToPath(new URL('../src/shims/constants.mjs', import.meta.url));
const childProcessShimPath = fileURLToPath(new URL('../src/shims/child-process.mjs', import.meta.url));
const cloudformationValidateShimPath = fileURLToPath(new URL('../src/shims/cloudformation-validate.mjs', import.meta.url));
const processShimPath = fileURLToPath(new URL('../src/shims/process.mjs', import.meta.url));
const globalShimPath = fileURLToPath(new URL('../src/shims/global.mjs', import.meta.url));
const bundlePath = fileURLToPath(new URL('../dist/aws-cdk.bundle.mjs', import.meta.url));
const componentPath = fileURLToPath(new URL('../dist/aws-cdk.wasm', import.meta.url));
const browserOutDir = new URL('../dist/browser/', import.meta.url);

await mkdir(new URL('../dist/', import.meta.url), { recursive: true });

const worldMetadata = await componentWitMetadataForWorld({ tag: 'path', val: witPath }, worldName);

// `nodeBuiltinPlugin`'s own `<name>Module` override options (`fsModule`,
// `cryptoModule`, `osModule`, ...) now fully replace a builtin without
// jco auto-wiring the matching `jco:node/*` WIT import (fixed upstream in
// jco 1.43.0 — https://github.com/bytecodealliance/jco/issues/2577), so
// our shims are wired through those options below instead of a Rolldown
// plugin that shadowed `nodeBuiltinPlugin`'s own resolution.
//
// `perf_hooks` still needs its own alias: `nodeBuiltinPlugin` only
// registers the `node:perf_hooks` specifier, not the bare one, and bare
// `perf_hooks` isn't in its `BARE_SPECIFIER_BUILTINS` fallback allowlist
// either — aws-cdk-lib's `App` imports it bare (`require("perf_hooks")`).
// `constants` and `@aws/cloudformation-validate` aren't Node builtins
// `nodeBuiltinPlugin` knows about at all, so they need the alias too.
// `process` also stays here rather than moving to `processModule`: jco's
// own `process` builtin wraps it in a `export { default } from ...; export
// * from ...;` virtual re-export module, which breaks the CJS-interop
// `require("process")` call sites `src/shims/process.mjs` was shaped for
// (confirmed by testing — resolving `process` straight to the shim file,
// as the alias does, doesn't hit that wrapper).
const shimAliasPlugin = {
  name: 'guest-builtin-shims',
  resolveId(id) {
    const shimPath = {
      perf_hooks: perfHooksShimPath,
      constants: constantsShimPath,
      'node:constants': constantsShimPath,
      process: processShimPath,
      'node:process': processShimPath,
      '@aws/cloudformation-validate': cloudformationValidateShimPath,
    }[id];
    return shimPath ?? null;
  },
};

const bundledSource = await bundleComponentSource(sourcePath, {
  inject: {
    process: [processShimPath, 'default'],
    global: [globalShimPath, 'default'],
  },
  external: ['wasi:cli/environment@0.2.12', 'wasi:filesystem/types@0.2.12', 'wasi:filesystem/preopens@0.2.12'],
  plugins: [
    shimAliasPlugin,
    // `fs`/`fs/promises` are overridden here rather than routed through
    // jco's own `nodejsVfsVia: 'wasi-filesystem'` option: that still goes
    // through jco's own invented `jco:node/fs` interface, which only
    // jco's JS-side `preview2-shim` can satisfy — plain `wasmtime` cannot
    // link it under any vfs mode as of jco 1.43.0. `src/shims/fs.mjs` +
    // `fs-promises.mjs` call `wasi:filesystem` directly instead, the same
    // way `src/cfn-client.mjs` calls `wasi:cli/environment` directly, so
    // the component stays wasmtime-runnable with real WASI filesystem
    // access rather than an in-memory shim.
    nodeBuiltinPlugin(worldMetadata, {
      fsModule: fsShimPath,
      fsPromisesModule: fsPromisesShimPath,
      cryptoModule: cryptoShimPath,
      zlibModule: zlibShimPath,
      perfHooksModule: perfHooksShimPath,
      streamModule: streamShimPath,
      osModule: osShimPath,
      childProcessModule: childProcessShimPath,
      // Safety net: every Node builtin this bundle touches is overridden
      // above, so this should never actually fire. Fail loudly instead of
      // silently rewriting our tracked world.wit if something new shows up.
      onWitRequirement(requirement) {
        throw new Error(`Unhandled Node builtin requires a WIT import: ${requirement.witImport}. Add a shim instead of letting jco auto-wire one.`);
      },
    }),
  ],
});
await writeFile(bundlePath, bundledSource);

const { component } = await componentize({
  sourcePath: bundlePath,
  witPath,
  worldName,
});

await writeFile(componentPath, component);
console.log(`Created Preview 2 aws-cdk component (${component.byteLength} bytes): ${componentPath}`);

const { files } = await transpile(component, {
  name: 'aws-cdk',
  asyncMode: 'jspi',
  asyncWasiImports: true,
  asyncWasiExports: true,
  instantiation: "async",
  quiet: true,
  bindgenEnableWasmExnref: true,
});

for (const [name, contents] of Object.entries(files)) {
  const outPath = new URL(name, browserOutDir);
  await mkdir(dirname(fileURLToPath(outPath)), { recursive: true });
  await writeFile(outPath, contents);
}

console.log(`Transpiled dist/aws-cdk.wasm into ${Object.keys(files).length} browser-ready files under ${browserOutDir}`);
