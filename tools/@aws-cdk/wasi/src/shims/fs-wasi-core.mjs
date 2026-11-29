import { getDirectories } from 'wasi:filesystem/preopens@0.2.12';

// Hand-rolled `node:fs` core backed directly by `wasi:filesystem` (not jco's
// own `jco:node/fs` compat layer — that interface has no standard-WASI
// implementation and only runs under jco's own JS-side host, never plain
// wasmtime; see .agents/jco-node-builtin-overrides.md). Scoped to exactly
// what `src/synth.mjs`/`src/init.mjs` need, plus the handful of sync calls
// `graceful-fs` makes eagerly at module load — all rooted under a single
// `/tmp` preopen. All `wasi:filesystem` descriptor calls are themselves
// synchronous; `fs-promises.mjs` just wraps these in `Promise.resolve()`.
const ROOT_MOUNT = '/tmp';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function rootDescriptor() {
  const preopen = getDirectories().find(([, mountPath]) => mountPath === ROOT_MOUNT);
  if (!preopen) {
    throw new Error(`No WASI preopen mounted at ${ROOT_MOUNT} (run wasmtime with --dir <host-dir>::${ROOT_MOUNT})`);
  }
  return preopen[0];
}

function relativePath(path) {
  if (path === ROOT_MOUNT) {
    return '.';
  }
  if (!path.startsWith(`${ROOT_MOUNT}/`)) {
    throw new Error(`Path must be under ${ROOT_MOUNT}: ${path}`);
  }
  return path.slice(ROOT_MOUNT.length + 1);
}

function isErrorCode(error, code) {
  return error?.payload === code;
}

function randomSuffix() {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => (byte % 36).toString(36)).join('');
}

function concatenate(chunks, totalLength) {
  const result = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

export function existsSync(path) {
  const root = rootDescriptor();
  try {
    root.statAt({}, relativePath(path));
    return true;
  } catch {
    return false;
  }
}

export function statSync(path) {
  const root = rootDescriptor();
  const stat = root.statAt({}, relativePath(path));
  return {
    isDirectory: () => stat.type === 'directory',
    isFile: () => stat.type === 'regular-file',
    size: Number(stat.size),
  };
}

export function mkdtempSync(prefix) {
  const root = rootDescriptor();
  const relativePrefix = relativePath(prefix);
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const candidate = `${relativePrefix}${randomSuffix()}`;
    try {
      root.createDirectoryAt(candidate);
      return `${ROOT_MOUNT}/${candidate}`;
    } catch (error) {
      if (!isErrorCode(error, 'exist')) {
        throw error;
      }
    }
  }
  throw new Error(`Could not create a unique temporary directory under ${prefix}`);
}

export function readFileSync(path, encoding) {
  const root = rootDescriptor();
  const descriptor = root.openAt({}, relativePath(path), {}, { read: true });
  try {
    const chunks = [];
    let totalLength = 0;
    let offset = BigInt(0);
    for (;;) {
      const [bytes, eof] = descriptor.read(BigInt(65536), offset);
      if (bytes.length > 0) {
        chunks.push(bytes);
        totalLength += bytes.length;
        offset += BigInt(bytes.length);
      }
      if (eof) {
        break;
      }
    }
    const data = concatenate(chunks, totalLength);
    return encoding ? decoder.decode(data) : data;
  } finally {
    descriptor[Symbol.dispose]();
  }
}

export function writeFileSync(path, data) {
  const root = rootDescriptor();
  const descriptor = root.openAt({}, relativePath(path), { create: true, truncate: true }, { write: true });
  try {
    const bytes = typeof data === 'string' ? encoder.encode(data) : data;
    let offset = BigInt(0);
    while (offset < BigInt(bytes.length)) {
      const written = descriptor.write(bytes.subarray(Number(offset)), offset);
      offset += written;
    }
  } finally {
    descriptor[Symbol.dispose]();
  }
}

export function mkdirSync(path, options = {}) {
  const root = rootDescriptor();
  const relative = relativePath(path);
  if (!options.recursive) {
    root.createDirectoryAt(relative);
    return;
  }
  const segments = relative.split('/').filter(Boolean);
  let current = '';
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    try {
      root.createDirectoryAt(current);
    } catch (error) {
      if (!isErrorCode(error, 'exist')) {
        throw error;
      }
    }
  }
}

export function readdirSync(path) {
  const root = rootDescriptor();
  const descriptor = root.openAt({}, relativePath(path), {}, {});
  try {
    const names = [];
    const stream = descriptor.readDirectory();
    let entry;
    while ((entry = stream.readDirectoryEntry()) !== undefined) {
      names.push(entry.name);
    }
    stream[Symbol.dispose]?.();
    return names;
  } finally {
    descriptor[Symbol.dispose]();
  }
}

function removeRecursiveSync(root, relative) {
  let stat;
  try {
    stat = root.statAt({}, relative);
  } catch (error) {
    if (isErrorCode(error, 'no-entry')) {
      return;
    }
    throw error;
  }
  if (stat.type !== 'directory') {
    root.unlinkFileAt(relative);
    return;
  }
  for (const name of readdirSync(`${ROOT_MOUNT}/${relative}`)) {
    removeRecursiveSync(root, `${relative}/${name}`);
  }
  root.removeDirectoryAt(relative);
}

export function rmSync(path, options = {}) {
  const root = rootDescriptor();
  const relative = relativePath(path);
  try {
    if (options.recursive) {
      removeRecursiveSync(root, relative);
    } else {
      root.unlinkFileAt(relative);
    }
  } catch (error) {
    if (options.force && isErrorCode(error, 'no-entry')) {
      return;
    }
    throw error;
  }
}
