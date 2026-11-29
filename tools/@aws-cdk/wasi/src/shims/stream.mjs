// Satisfies transitive `require('stream')` (graceful-fs's legacy
// ReadStream/WriteStream support) without pulling in a full polyfill; none
// of this prototype's code paths actually stream.
export function Stream() {}

export const Readable = Stream;
export const Writable = Stream;
export const Duplex = Stream;
export const Transform = Stream;
export const PassThrough = Stream;

export default { Stream, Readable, Writable, Duplex, Transform, PassThrough };
