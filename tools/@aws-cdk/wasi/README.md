# aws-cdk as a WASI Preview 2 component

This prototype compiles a working subset of the `cdk` CLI — `synth`, `ls`,
`init`, `deploy`, `diff`, `destroy`, `bootstrap`, and `--version` — into a single
WebAssembly Preview 2 component, `dist/aws-cdk.wasm`, built with
[ComponentizeJS](https://github.com/bytecodealliance/componentize-js). The
build then runs [`jco`](https://github.com/bytecodealliance/jco)'s
`transpile` on that component to produce `dist/browser/` — plain JS + core
Wasm modules that run the same component directly in a JS host (Node or a
browser) via `@bytecodealliance/preview2-shim`, with no `wasmtime` needed.
Both outputs are tested: the raw component under `wasmtime`, and the
transpiled one under plain Node.

It targets the TypeScript workshop's first app (the "Hello CDK" step): an SQS
queue, an SNS topic, and their subscription. `src/synth.mjs` reproduces that
exact app (same stack/construct IDs, same `cdk.json` feature flags) rather
than an approximation of it. Its output has been compared against a real
`cdk synth` of the workshop project and matches exactly, modulo the
`CDKMetadata` resource and `aws:cdk:path` metadata that only the `cdk` CLI
adds (see Scope below). `deploy`/`diff`/`destroy`/`bootstrap` talk to a
CloudFormation-shaped endpoint but never to real AWS — see below.

Every export's WIT return type is `result<string, string>`, not a plain
`string`. A guest JS exception that escapes a plain-`string` export aborts
the whole StarlingMonkey instance with an opaque `wasm trap: unreachable`
and no error detail reaching the host; `result<string, string>` lets
componentize-js's generated bindings catch it and lift it into the `err`
case instead (`src/aws-cdk-entry.mjs`'s `asResult()` wraps each export body
to convert any thrown value to a string first, since componentize-js can
only lift an `err` payload that already matches the declared error type —
throwing a bare `Error` object still traps). Callers see this as
`ok("...")`/`err("...")` under `wasmtime --invoke`, or as a plain return
value on success / a thrown `ComponentError` on failure when calling the
`jco transpile`d JS directly (`dist/browser/aws-cdk.js`). Both
`test-wasm.mjs` and `test-browser.mjs` assert the failure path explicitly
(calling `deploy` with no `CFN_ENDPOINT` set).

## Exports

| Export | `cdk` equivalent | What it does |
|---|---|---|
| `synthesize` | `cdk synth` | Synthesizes the app, returns its stack name and CloudFormation template. |
| `list-stacks` | `cdk ls` | Returns the app's stack names. |
| `init` | `cdk init app --language typescript` | Scaffolds the project's files (through real `wasi:filesystem` calls — see Scope), with the same placeholder substitution the real CLI does. |
| `deploy` | `cdk deploy` | Synthesizes the app, then runs CreateChangeSet → poll → ExecuteChangeSet → poll → DescribeStacks against `CFN_ENDPOINT`. |
| `diff` | `cdk diff` | Compares the local template against the deployed one (via GetTemplate) and reports added/removed/modified logical resource IDs. |
| `destroy` | `cdk destroy` | Runs DeleteStack → poll DescribeStacks until the stack is gone. |
| `bootstrap` | `cdk bootstrap` | Runs the same CreateChangeSet/poll/Execute/poll sequence as `deploy`, against the real `CDKToolkit` bootstrap template instead of the app. |
| `version` | `cdk --version` | Returns the `aws-cdk-lib` version this component was built against. |

`synthesize`, `list-stacks`, `init`, and `version` are pure synthesis/templating
with no network access. `deploy`, `diff`, `destroy`, and `bootstrap` read
`CFN_ENDPOINT` (via an explicit `wasi:cli/environment` import — see Scope)
and talk to it over plain HTTP; nothing in this component signs requests or
reaches real AWS.

## Run

```sh
npm install
npm run synth        # reference: plain Node.js synthesis, writes JSON to stdout
npm test             # reference: asserts the Node.js synthesis output
npm run build        # componentizes to dist/aws-cdk.wasm, then transpiles to dist/browser/
npm run test:wasm    # runs every export under wasmtime and checks it
npm run test:browser # runs every export via the transpiled dist/browser/aws-cdk.js, no wasmtime
```

`npm run build` (`scripts/build.mjs`) runs two steps:
1. Bundles `src/aws-cdk-entry.mjs` with jco's own Rolldown-based bundler
   (`bundleComponentSource`/`nodeBuiltinPlugin` — internal to
   `@bytecodealliance/jco`, not part of its public API; see
   `.agents/jco-node-builtin-overrides.md`), with guest shims for
   `node:crypto`, `node:perf_hooks`, `node:zlib`, `node:stream`,
   `node:os`, `node:child_process`, `node:process`,
   `@aws/cloudformation-validate`, and `node:fs`/`node:fs/promises` — see
   Scope — then hands the bundled source to ComponentizeJS along with
   `wit/aws-cdk/world.wit`, which declares explicit `wasi:cli/environment`
   and `wasi:filesystem/{types,preopens}` imports (needed for `CFN_ENDPOINT`
   and real filesystem access respectively; not auto-wired by
   ComponentizeJS the way `fetch`/`crypto` are) plus its vendored WASI
   0.2.12 dependency packages in `wit/aws-cdk/deps/`. Output:
   `dist/aws-cdk.wasm`.
2. Calls `@bytecodealliance/jco`'s `transpile()` on that component
   (`asyncMode: 'jspi'`, `asyncWasiImports`/`asyncWasiExports` enabled,
   `optimize: true`) to produce `dist/browser/`: an ES module (`aws-cdk.js`)
   plus two core Wasm modules and `.d.ts` types, importing
   `@bytecodealliance/preview2-shim` for its WASI interfaces instead of
   requiring a Preview 2 runtime host like `wasmtime`. `optimize: true` runs
   wasm-opt's default `-Oz` recipe on those core modules, which only shaves
   about 1% off their size — most of what's there is Wizer-snapshotted JS
   engine/heap state, not Wasm instructions, so wasm-opt's code-level passes
   don't have much to work with (confirmed: a much more aggressive flag set
   recovered under 1 KB more for roughly 100x the build time).

`npm run test:wasm`:
- Invokes `synthesize`, `list-stacks`, and `init` under
  `wasmtime run -S http=y --dir <fresh-host-tmp-dir>::/tmp` (`http=y` is
  required because ComponentizeJS's Preview 2 runtime imports `wasi:http`
  unconditionally, even for exports that never call `fetch`; `--dir` is
  required because `src/synth.mjs`/`init.mjs` write real temporary files
  through `wasi:filesystem` — see Scope) and asserts each matches the Node.js reference
  output byte-for-byte. `init`'s output has also been diffed directly
  against the real files in `cdk-ts-workshop`: 10 of 11 generated files are
  byte-identical to what `cdk init` actually produced; the one exception,
  `lib/<name>-stack.ts`, differs only because the real repo has the
  workshop's step-1 code changes applied on top of the freshly scaffolded
  stub.
- Starts `scripts/mock-cfn-server.mjs` — a plain in-process Node HTTP server
  standing in for CloudFormation, implementing `CreateChangeSet`,
  `DescribeChangeSet`, `ExecuteChangeSet`, `DescribeStacks`, `GetTemplate`,
  and `DeleteStack` against an in-memory stack/changeset map, with
  changesets and stacks settling to a terminal status (or, for deletes,
  disappearing) on a short timer so the component has to poll, like the real
  service — then runs the sequence a
  `cdk bootstrap && cdk deploy && cdk diff && cdk destroy` session would
  produce, under `wasmtime run -S http=y -S inherit-network=y` (loopback
  connections need `inherit-network`; a call to a public AWS endpoint would
  not) with `CFN_ENDPOINT` pointing at the mock server's `127.0.0.1` URL.

`npm run test:browser` runs the same sequence against `dist/browser/aws-cdk.js`
with plain `import()` and no `wasmtime` at all — proving the transpiled
output actually runs, not just that it was produced. It still has to run
the mock server (`scripts/mock-cfn-server.mjs`) in its own child process
rather than in-process: the transpiled component's sync/`jspi` WASI calls
block the Node main thread while they run, and an in-process HTTP server's
accept loop runs on that same main thread, so the request and the server
would deadlock against each other. `wasi:cli/environment` is also
snapshotted the first time the component reads it, so `CFN_ENDPOINT` has to
be set before `import()`-ing the module, not merely before calling
`bootstrap`/`deploy`/`diff`/`destroy`. Likewise, `preview2-shim`'s
filesystem needs a preopen registered (`_addPreopen('/tmp', ...)`) before
the module is imported, the same way `--dir` works for `wasmtime`.

## Size

`dist/aws-cdk.wasm` is about 67 MB. Most of that is fixed cost — the
StarlingMonkey JS engine plus whatever of `aws-cdk-lib`'s module graph is
reachable from `aws-cdk-lib/core`, `aws-sns`, `aws-sns-subscriptions`, and
`aws-sqs` gets evaluated into the component's Wizer snapshot regardless of
which of our own exports actually run — the bundled source itself is only a
few MB. What measurably shrinks it:

- Shimming dependencies that are statically reachable but never actually
  invoked by any code path this component exercises: `node:zlib` and
  `node:stream` (pulled in by `aws-cdk-lib`'s analytics-metadata encoding
  and `graceful-fs`'s legacy stream support, respectively — both dead code
  here since `src/synth.mjs` never triggers a `CDKMetadata` resource or a
  streaming `fs` call), `node:os` and `node:child_process` (platform checks
  and asset-bundling shell-outs this prototype's app never reaches), and
  `@aws/cloudformation-validate` (the native validation engine
  `builtinCloudFormationValidation: false` ensures is never initialized).
- `transpile`'s `optimize: true` runs wasm-opt's default `-Oz` recipe on
  `dist/browser/`'s core Wasm modules, which only shaves about 1% off their
  size — most of what's there is Wizer-snapshotted JS engine/heap state,
  not Wasm instructions, so wasm-opt's code-level passes don't have much to
  work with (confirmed: a much more aggressive flag set recovered under
  1 KB more for roughly 100x the build time).

Further reduction would mean trimming `aws-cdk-lib`'s own reachable module
graph (e.g. `region-info`'s ~1.4 MB generated region table), which isn't
something this prototype's import surface controls.

## Scope and known constraints

- The app is fixed in `src/synth.mjs`; there is no editor or TypeScript
  compilation in the browser.
- It synthesizes one stack and returns its stack name and CloudFormation
  template, not the complete cloud assembly.
- Lambda assets, context lookups, and AWS credentials are out of scope.
- The app's own filesystem access (`mkdtemp`/`readFile`/`writeFile`/`mkdir`/
  `rm`, used by `src/synth.mjs`/`init.mjs`) goes through
  `src/shims/fs.mjs`/`fs-promises.mjs`/`fs-wasi-core.mjs`, which call
  `wasi:filesystem/preopens` and `wasi:filesystem/types` directly — real
  WASI filesystem calls, not an in-memory shim, scoped to a single `/tmp`
  preopen. `wasmtime` needs `--dir <host-dir>::/tmp` to supply it; see Run.
  Only the specific operations those two files use are implemented; this is
  not a general-purpose `fs` polyfill.
- `node:crypto` is shimmed with `@noble/hashes` (md5, sha1, sha256) — only
  the digests CDK core synthesis uses. Any other digest will throw.
- The built-in CloudFormation Validate plugin
  (`builtinCloudFormationValidation`) is disabled in `src/synth.mjs`: it
  loads Rego rule files and a native validation engine from disk at synth
  time, which is out of scope for this prototype. Its JS binding module is
  also stubbed out at build time (see Size) since it's never invoked.
- A `process` shim covers the subset of the Node `process` API that
  `aws-cdk-lib` touches during synthesis (env, cwd/chdir, nextTick, stdio
  writes, uid/gid stubs); it is not a general-purpose `process` polyfill.
- `dist/aws-cdk.wasm` does not reach real AWS and is not meant to:
  `deploy`/`diff`/`destroy`/`bootstrap` talk to the local mock
  CloudFormation server over unauthenticated plain HTTP, with no SigV4
  signing, no asset upload to S3 (the workshop app has no assets to upload),
  no rollback handling, and no support for stack updates (`deploy` always
  uses `ChangeSetType=CREATE`; re-running it against an already-deployed
  stack is not handled). The mock server's response shapes are modeled on
  the real CloudFormation Query API but are not validated against it beyond
  what this prototype's own client needs to parse.
- `diff` does a flat, whole-resource JSON comparison per logical ID (add /
  remove / modify) against the last-deployed template. It does not compute
  property-level changes, replacement-vs-in-place classification, or IAM
  policy diffs the way the real `cdk diff` does.
- `list-stacks` (`cdk ls`) only reflects this fixed single-stack app; it does
  not exercise anything a multi-stack app would need (stage/stack selection,
  `--long`, dependency ordering).
- `init` (`cdk init app --language typescript`) hand-rolls the same
  placeholder substitution (`%name%`, `%name.PascalCased%`, `%stackname%`,
  etc. — see `expandPlaceholders` in `src/init.mjs`) that
  `aws-cdk/lib/commands/init/init.js`'s `expandPlaceholders` does, against
  vendored copies of the real `app/typescript` template files
  (`src/init-templates/typescript/`, each wrapped as a `.mjs` module
  exporting a JSON-escaped string so no bundler-specific text-asset loader
  is needed). The project name is fixed to `cdk-ts-workshop` rather than taken
  from a target directory argument, and only the `app`/`typescript`
  template is implemented — no `sample-app` template, no other languages,
  no interactive prompts, and no `npm install` after scaffolding.
- `bootstrap` always creates (never updates) the `CDKToolkit` stack, passes
  no Parameters (the template's own defaults apply; the mock doesn't resolve
  them either way), and does not pick a qualifier, trust relationships, or
  custom permissions boundary — real `cdk bootstrap`'s CLI flags for all of
  that are not implemented. `src/bootstrap-template.json` is the real
  `CDKToolkit` template
  (`node_modules/aws-cdk/lib/api/bootstrap/bootstrap-template.yaml` in the
  workshop project) converted to JSON once with `js-yaml` at vendoring
  time — not at runtime, so the component never needs a YAML parser.
- A real `cdk deploy`/`diff`/`destroy`/`bootstrap` against AWS would still
  need SigV4-signed requests, asset publishing to S3, and handling for
  `ROLLBACK_*` and `UPDATE_ROLLBACK_*` statuses — none of which this
  prototype implements. (A SigV4-signed, real AWS `sts:GetCallerIdentity`
  call using the platform's native `fetch`/`SubtleCrypto` — proving the
  networking and credentials path works — was previously prototyped
  separately and removed; the technique is: build the canonical request by
  hand, sign it with `crypto.subtle` HMAC-SHA256, and read credentials via
  the same `wasi:cli/environment` import this component already uses for
  `CFN_ENDPOINT`.)
