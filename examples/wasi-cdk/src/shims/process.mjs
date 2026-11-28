let cwd = '/';

export const process = {
  env: {},
  platform: 'linux',
  arch: 'wasm32',
  version: 'v22.0.0',
  versions: { node: '22.0.0' },
  argv: ['node', 'synth.mjs'],
  exitCode: 0,
  cwd() {
    return cwd;
  },
  chdir(dir) {
    cwd = dir;
  },
  nextTick(fn, ...args) {
    queueMicrotask(() => fn(...args));
  },
  emitWarning() {},
  on() {},
  once() {},
  off() {},
  removeListener() {},
  getuid() {
    return 0;
  },
  getgid() {
    return 0;
  },
  binding() {
    throw new Error('process.binding is not supported');
  },
  stdout: { write() { return true; } },
  stderr: { write() { return true; } },
};

export default process;
