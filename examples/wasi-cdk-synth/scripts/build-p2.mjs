import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { transformAsync } from '@babel/core';
import transformUnicodePropertyRegex from '@babel/plugin-transform-unicode-property-regex';
import { build } from 'esbuild';
import { nodeModulesPolyfillPlugin } from 'esbuild-plugins-node-modules-polyfill';
import { componentize } from '@bytecodealliance/componentize-js';

const sourcePath = fileURLToPath(new URL('../src/component-entry.mjs', import.meta.url));
const witPath = fileURLToPath(new URL('../wit/synth.wit', import.meta.url));
const filesystemShimPath = fileURLToPath(new URL('../src/shims/fs.mjs', import.meta.url));
const filesystemPromisesShimPath = fileURLToPath(new URL('../src/shims/fs-promises.mjs', import.meta.url));
const cryptoShimPath = fileURLToPath(new URL('../src/shims/crypto.mjs', import.meta.url));
const processShimPath = fileURLToPath(new URL('../src/shims/process.mjs', import.meta.url));
const perfHooksShimPath = fileURLToPath(new URL('../src/shims/perf-hooks.mjs', import.meta.url));
const bundlePath = fileURLToPath(new URL('../dist/synth.bundle.mjs', import.meta.url));
const componentPath = fileURLToPath(new URL('../dist/synth.wasm', import.meta.url));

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

const bundle = await build({
  entryPoints: [sourcePath],
  outfile: bundlePath,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  define: {
    navigator: '{"language":"en"}',
  },
  inject: [processShimPath],
  write: false,
  plugins: [
    unicodeRegexCompatibilityPlugin,
    filesystemShimPlugin,
    cryptoShimPlugin,
    perfHooksShimPlugin,
    nodeModulesPolyfillPlugin({ fallback: 'error' }),
  ],
});
await writeFile(bundlePath, bundle.outputFiles[0].contents);

const { component } = await componentize({
  sourcePath: bundlePath,
  witPath,
  worldName: 'browser-synth',
});

await writeFile(componentPath, component);
console.log(`Created Preview 2 synth component (${component.byteLength} bytes): ${componentPath}`);
