// Satisfies `graceful-fs`'s eager `require('constants')` (checked only to
// decide whether to patch `lchmod` on Node versions older than 0.6.2 — our
// `process.mjs` shim always reports `v22.0.0`, so that branch never runs).
// No real OS constants are needed in this environment.
export default {};
