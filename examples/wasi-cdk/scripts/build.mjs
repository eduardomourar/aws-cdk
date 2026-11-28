import { dirname } from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { transformAsync } from '@babel/core';
import transformUnicodePropertyRegex from '@babel/plugin-transform-unicode-property-regex';
import { build } from 'esbuild';
import { nodeModulesPolyfillPlugin } from 'esbuild-plugins-node-modules-polyfill';
import { componentize } from '@bytecodealliance/componentize-js';
import { transpile } from '@bytecodealliance/jco';

const sourcePath = fileURLToPath(new URL('../src/aws-cdk-entry.mjs', import.meta.url));
const witPath = fileURLToPath(new URL('../wit/aws-cdk/', import.meta.url));
const filesystemShimPath = fileURLToPath(new URL('../src/shims/fs.mjs', import.meta.url));
const filesystemPromisesShimPath = fileURLToPath(new URL('../src/shims/fs-promises.mjs', import.meta.url));
const cryptoShimPath = fileURLToPath(new URL('../src/shims/crypto.mjs', import.meta.url));
const processShimPath = fileURLToPath(new URL('../src/shims/process.mjs', import.meta.url));
const perfHooksShimPath = fileURLToPath(new URL('../src/shims/perf-hooks.mjs', import.meta.url));
const zlibShimPath = fileURLToPath(new URL('../src/shims/zlib.mjs', import.meta.url));
const streamShimPath = fileURLToPath(new URL('../src/shims/stream.mjs', import.meta.url));
const cloudformationValidateShimPath = fileURLToPath(new URL('../src/shims/cloudformation-validate.mjs', import.meta.url));
const bundlePath = fileURLToPath(new URL('../dist/aws-cdk.bundle.mjs', import.meta.url));
const componentPath = fileURLToPath(new URL('../dist/aws-cdk.wasm', import.meta.url));
const browserOutDir = new URL('../dist/browser/', import.meta.url);

await mkdir(new URL('../dist/', import.meta.url), { recursive: true });

const unicodeRegexCompatibilityPlugin = {
  name: 'unicode-regex-compatibility',
  setup(esbuild) {
    esbuild.onLoad({ filter: /\.m?js$/ }, async (args) => {
      const source = await readFile(args.path, 'utf8');
      if (!source.includes('\\p{')) {
        return;
      }

      const transformed = await transformAsync(source, {
        babelrc: false,
        configFile: false,
        plugins: [transformUnicodePropertyRegex],
      });
      if (transformed?.code === undefined || transformed.code === null) {
        throw new Error(`Babel did not return transformed code for ${args.path}`);
      }
      return { contents: transformed.code, loader: 'js' };
    });
  },
};

const filesystemShimPlugin = {
  name: 'guest-filesystem-shim',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^(node:)?fs(?:\/promises)?$/ }, (args) => ({
      path: args.path.endsWith('/promises') ? filesystemPromisesShimPath : filesystemShimPath,
    }));
  },
};

const cryptoShimPlugin = {
  name: 'guest-crypto-shim',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^(node:)?crypto$/ }, () => ({
      path: cryptoShimPath,
    }));
  },
};

const perfHooksShimPlugin = {
  name: 'guest-perf-hooks-shim',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^(node:)?perf_hooks$/ }, () => ({
      path: perfHooksShimPath,
    }));
  },
};

const zlibShimPlugin = {
  name: 'guest-zlib-shim',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^(node:)?zlib$/ }, () => ({
      path: zlibShimPath,
    }));
  },
};

const streamShimPlugin = {
  name: 'guest-stream-shim',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^(node:)?stream$/ }, () => ({
      path: streamShimPath,
    }));
  },
};

const cloudformationValidateShimPlugin = {
  name: 'guest-cloudformation-validate-shim',
  setup(esbuild) {
    esbuild.onResolve({ filter: /^@aws\/cloudformation-validate$/ }, () => ({
      path: cloudformationValidateShimPath,
    }));
  },
};

const bundle = await build({
  entryPoints: [sourcePath],
  outfile: bundlePath,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  treeShaking: true,
  legalComments: 'none',
  define: {
    navigator: '{"language":"en"}',
  },
  inject: [processShimPath],
  external: ['wasi:cli/environment@0.2.12'],
  write: false,
  plugins: [
    unicodeRegexCompatibilityPlugin,
    filesystemShimPlugin,
    cryptoShimPlugin,
    perfHooksShimPlugin,
    zlibShimPlugin,
    streamShimPlugin,
    cloudformationValidateShimPlugin,
    nodeModulesPolyfillPlugin({ fallback: 'error' }),
  ],
});
await writeFile(bundlePath, bundle.outputFiles[0].contents);

const { component } = await componentize({
  sourcePath: bundlePath,
  witPath,
  worldName: 'browser-aws-cdk',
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
