import { dirname } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { componentWitMetadataForWorld } from '@bytecodealliance/jco-transpile';
import { componentize } from '@bytecodealliance/componentize-js';
import { transpile } from '@bytecodealliance/jco';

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

// jco's node-builtins plugin claims these specifiers' resolveId itself,
// which runs ahead of Rolldown's native `resolve.alias` resolution step —
// so a plain alias config doesn't override it. An explicit plugin ordered
// before `nodeBuiltinPlugin` in the `plugins` array does, since Rolldown
// runs each plugin's `resolveId` hook in order and uses the first non-null
// result.
//
// `fs`/`fs/promises` are shimmed here too, not routed through jco's own
// `nodejsVfsVia: 'wasi-filesystem'` option: that still goes through jco's
// own invented `jco:node/fs` interface, which only jco's JS-side
// `preview2-shim` can satisfy — plain `wasmtime` cannot link it under any
// vfs mode (confirmed; see .agents/jco-node-builtin-overrides.md).
// `src/shims/fs-promises.mjs` instead calls `wasi:filesystem` directly, the
// same way `src/cfn-client.mjs` calls `wasi:cli/environment` directly, so
// the component stays wasmtime-runnable with real WASI filesystem access
// rather than an in-memory shim.
const shimAliasPlugin = {
  name: 'guest-builtin-shims',
  resolveId(id) {
    const shimPath = {
      fs: fsShimPath,
      'node:fs': fsShimPath,
      'fs/promises': fsPromisesShimPath,
      'node:fs/promises': fsPromisesShimPath,
      crypto: cryptoShimPath,
      'node:crypto': cryptoShimPath,
      perf_hooks: perfHooksShimPath,
      'node:perf_hooks': perfHooksShimPath,
      zlib: zlibShimPath,
      'node:zlib': zlibShimPath,
      stream: streamShimPath,
      'node:stream': streamShimPath,
      os: osShimPath,
      'node:os': osShimPath,
      constants: constantsShimPath,
      'node:constants': constantsShimPath,
      child_process: childProcessShimPath,
      'node:child_process': childProcessShimPath,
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
    // Safety net: every Node builtin this bundle touches is shimmed above,
    // so this should never actually fire. Fail loudly instead of silently
    // rewriting our tracked world.wit if something new shows up.
    nodeBuiltinPlugin(worldMetadata, {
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

// `optimize: true` runs wasm-opt with its default `-Oz` recipe, which only
// shaves ~1% off this component's core Wasm modules: the bulk of its size
// is Wizer-snapshotted JS engine/heap state, not Wasm instructions, so it
// isn't something wasm-opt's code-level passes can shrink much further
// (confirmed by comparing against a much more aggressive wasm-opt flag set,
// which recovered under 1 KB more for 100x the build time).
const { files } = await transpile(component, {
  name: 'aws-cdk',
  asyncMode: 'jspi',
  asyncWasiImports: true,
  asyncWasiExports: true,
  instantiation: "async",
  optimize: true,
  quiet: true,
  bindgenEnableWasmExnref: true,
});

for (const [name, contents] of Object.entries(files)) {
  const outPath = new URL(name, browserOutDir);
  await mkdir(dirname(fileURLToPath(outPath)), { recursive: true });
  await writeFile(outPath, contents);
}

console.log(`Transpiled dist/aws-cdk.wasm into ${Object.keys(files).length} browser-ready files under ${browserOutDir}`);
