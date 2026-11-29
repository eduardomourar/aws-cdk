import * as core from './fs-wasi-core.mjs';
import * as promises from './fs-promises.mjs';

// `graceful-fs` (pulled in by `fs-extra`, itself a lazy dependency of
// aws-cdk-lib's `App`/`Stack`) calls `fs.existsSync` eagerly at module load,
// not just when actually used — so the bare, synchronous `node:fs` surface
// needs to exist even though this prototype's own code only calls the
// `fs/promises` surface (see `src/synth.mjs`/`init.mjs`).
export const {
  existsSync,
  statSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  readdirSync,
  rmSync,
} = core;

export { promises };

export default { ...core, promises };
