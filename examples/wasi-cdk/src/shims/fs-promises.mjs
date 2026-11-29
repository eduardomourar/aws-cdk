import * as core from './fs-wasi-core.mjs';

export async function mkdtemp(prefix) {
  return core.mkdtempSync(prefix);
}

export async function readFile(path, encoding) {
  return core.readFileSync(path, encoding);
}

export async function writeFile(path, data) {
  return core.writeFileSync(path, data);
}

export async function mkdir(path, options) {
  return core.mkdirSync(path, options);
}

export async function rm(path, options) {
  return core.rmSync(path, options);
}

export default { mkdtemp, readFile, writeFile, mkdir, rm };
