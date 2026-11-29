// Individual named exports, not one object behind a single `default` export:
// Rolldown's CJS interop for `require()` callers (e.g.
// `aws-cdk-lib/core/lib/debug.js`'s `require("process")`) copies each named
// export onto a flat object — a single `default` export alone would leave
// that object with no top-level `env`/`cwd`/etc. `inject` (used for the free
// `process` identifier) still reads the `default` export below.
let currentWorkingDirectory = '/';

export const env = {};
export const platform = 'linux';
export const arch = 'wasm32';
export const version = 'v22.0.0';
export const versions = { node: '22.0.0' };
export const argv = ['node', 'synth.mjs'];
export let exitCode = 0;

export function cwd() {
  return currentWorkingDirectory;
}

export function chdir(dir) {
  currentWorkingDirectory = dir;
}

export function nextTick(fn, ...args) {
  queueMicrotask(() => fn(...args));
}

export function emitWarning() {}
export function on() {}
export function once() {}
export function off() {}
export function removeListener() {}

export function getuid() {
  return 0;
}

export function getgid() {
  return 0;
}

export function binding() {
  throw new Error('process.binding is not supported');
}

export const stdout = { write() { return true; } };
export const stderr = { write() { return true; } };

export default {
  env,
  platform,
  arch,
  version,
  versions,
  argv,
  exitCode,
  cwd,
  chdir,
  nextTick,
  emitWarning,
  on,
  once,
  off,
  removeListener,
  getuid,
  getgid,
  binding,
  stdout,
  stderr,
};
