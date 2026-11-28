import { md5 } from '@noble/hashes/legacy';
import { sha1 } from '@noble/hashes/sha1';
import { sha256 } from '@noble/hashes/sha2';

const algorithms = { md5, sha1, sha256 };
const encoder = new TextEncoder();

export function createHash(algorithm) {
  const hash = algorithms[algorithm];
  if (!hash) {
    throw new Error(`Unsupported hash algorithm: ${algorithm}`);
  }

  const chunks = [];
  let length = 0;
  return {
    update(value, encoding) {
      const bytes = typeof value === 'string'
        ? encoding === 'hex'
          ? Uint8Array.from(value.match(/.{2}/g) ?? [], byte => Number.parseInt(byte, 16))
          : encoder.encode(value)
        : new Uint8Array(value);
      chunks.push(bytes);
      length += bytes.length;
      return this;
    },
    digest(encoding) {
      const input = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        input.set(chunk, offset);
        offset += chunk.length;
      }

      const digest = hash(input);
      if (encoding === 'hex') {
        return Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      }
      if (encoding !== undefined) {
        throw new Error(`Unsupported digest encoding: ${encoding}`);
      }
      return digest;
    },
  };
}

export default { createHash };
