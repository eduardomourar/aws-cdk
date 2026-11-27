# CDK synth prototype baseline

This prototype targets the TypeScript workshop's first synth app: an SQS queue,
an SNS topic, and their subscription. It synthesizes the fixed app with the
published CDK package and returns the stack template as JSON. This establishes
the Node.js reference output for a later componentized implementation.

## Run

```sh
npm install
npm run synth
npm test
npm run probe:p2
npm run build:p2
npm run test:p2
```

`npm run synth` writes the JSON result to stdout. Synthesis uses a temporary
directory for the Cloud Assembly and removes it after reading the template.
`npm run probe:p2` builds a small WebAssembly component using ComponentizeJS's
Preview 2 adapter and writes it to `dist/p2-probe.wasm`. The probe can be
inspected with `npx jco wit dist/p2-probe.wasm`.
`npm run build:p2` bundles the workshop app with esbuild and ComponentizeJS,
using guest shims for `node:fs`, `node:fs/promises`, `node:crypto`,
`node:perf_hooks`, and `process`, and writes the component to
`dist/synth.wasm`.
`npm run test:p2` runs that component with `wasmtime` (`-S http=y`, required
because ComponentizeJS's Preview 2 runtime imports `wasi:http` unconditionally)
and asserts its output matches the Node.js reference synthesis byte-for-byte.

## Scope and known constraints

- The app is fixed in `src/synth.mjs`; there is no editor or TypeScript
  compilation in the browser.
- It synthesizes one stack and returns its stack name and CloudFormation
  template, not the complete cloud assembly.
- Lambda assets, context lookups, deployment, and AWS credentials are out of
  scope.
- `dist/synth.wasm` runs end-to-end under `wasmtime` as a Preview 2 component
  and reproduces the Node.js reference template exactly (verified by
  `npm run test:p2`).
- The app's own filesystem access goes through an in-memory `memfs` shim
  (`src/shims/fs.mjs`); nothing is written to a real filesystem.
- `node:crypto` is shimmed with `@noble/hashes` (md5, sha1, sha256) — only the
  digests CDK core synthesis uses. Any other digest will throw.
- The built-in CloudFormation Validate plugin
  (`builtinCloudFormationValidation`) is disabled in `src/synth.mjs`: it loads
  Rego rule files and a native validation engine from disk at synth time,
  which is out of scope for this prototype.
- A `process` shim covers the subset of the Node `process` API that
  `aws-cdk-lib` touches during synthesis (env, cwd/chdir, nextTick, stdio
  writes, uid/gid stubs); it is not a general-purpose `process` polyfill.
