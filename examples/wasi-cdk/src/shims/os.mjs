// Satisfies transitive `require('os')` (aws-cdk-lib's bundling/perf/asset-staging
// modules check the platform for Windows-specific workarounds) with jco's
// expected full `node:os` export surface; none of this prototype's code
// paths run on an actual OS worth reporting, so values are static stubs.
function unimplemented(name) {
  return () => {
    throw new Error(`os.${name} is not supported in this environment`);
  };
}

export const EOL = '\n';
export const devNull = '/dev/null';
export const constants = {
  signals: {},
  errno: {},
  priority: {},
};

export function platform() {
  return 'linux';
}

export function type() {
  return 'Linux';
}

export function arch() {
  return 'wasm32';
}

export function release() {
  return '0.0.0';
}

export function machine() {
  return 'wasm32';
}

export function endianness() {
  return 'LE';
}

export function tmpdir() {
  return '/tmp';
}

export function homedir() {
  return '/';
}

export function hostname() {
  return 'localhost';
}

export function cpus() {
  return [];
}

export function availableParallelism() {
  return 1;
}

export function totalmem() {
  return 0;
}

export function freemem() {
  return 0;
}

export function loadavg() {
  return [0, 0, 0];
}

export function uptime() {
  return 0;
}

export function networkInterfaces() {
  return {};
}

export function userInfo() {
  return { username: '', uid: -1, gid: -1, shell: null, homedir: '/' };
}

export function version() {
  return '';
}

export const getPriority = unimplemented('getPriority');
export const setPriority = unimplemented('setPriority');

export default {
  EOL,
  devNull,
  constants,
  platform,
  type,
  arch,
  release,
  machine,
  endianness,
  tmpdir,
  homedir,
  hostname,
  cpus,
  availableParallelism,
  totalmem,
  freemem,
  loadavg,
  uptime,
  networkInterfaces,
  userInfo,
  version,
  getPriority,
  setPriority,
};
