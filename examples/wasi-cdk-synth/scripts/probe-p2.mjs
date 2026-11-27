import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { componentize } from '@bytecodealliance/componentize-js';

const sourcePath = fileURLToPath(new URL('../src/p2-probe.mjs', import.meta.url));
const witPath = fileURLToPath(new URL('../wit/p2-probe.wit', import.meta.url));
const outputPath = fileURLToPath(new URL('../dist/p2-probe.wasm', import.meta.url));

const { component } = await componentize({
  sourcePath,
  witPath,
  worldName: 'browser-synth',
});

await mkdir(new URL('../dist/', import.meta.url), { recursive: true });
await writeFile(outputPath, component);
console.log(`Created Preview 2 probe component (${component.byteLength} bytes): ${outputPath}`);
