// Satisfies transitive `require('child_process')` (aws-cdk-lib's asset
// bundling spawns Docker/esbuild as child processes) with jco's expected
// full `node:child_process` export surface; this prototype never builds
// assets, so no code path here actually spawns anything.
function unimplemented(name) {
  return () => {
    throw new Error(`child_process.${name} is not supported in this environment`);
  };
}

export class ChildProcess {
  constructor() {
    throw new Error('child_process.ChildProcess is not supported in this environment');
  }
}

export const spawn = unimplemented('spawn');
export const spawnSync = unimplemented('spawnSync');
export const exec = unimplemented('exec');
export const execSync = unimplemented('execSync');
export const execFile = unimplemented('execFile');
export const execFileSync = unimplemented('execFileSync');
export const fork = unimplemented('fork');

export default { ChildProcess, spawn, spawnSync, exec, execSync, execFile, execFileSync, fork };
