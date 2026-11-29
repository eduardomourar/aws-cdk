// Each export's WIT return type is `result<string, string>`, not a plain
// `string`: a JS exception that escapes a plain-`string` export aborts the
// whole StarlingMonkey instance with an opaque `unreachable` trap and no
// error detail reaching the host. Catching here and throwing a string lets
// componentize-js's generated bindings lift it into the `err` case instead.
// A result that's already a string (e.g. `version`) is returned as-is
// rather than JSON-quoted, since it needs no further encoding to fit the
// WIT `string` success type.
async function asResult(run) {
  try {
    const result = await run();
    return typeof result === 'string' ? result : JSON.stringify(result);
  } catch (error) {
    throw error instanceof Error ? error.message : String(error);
  }
}

export async function synthesize() {
  return asResult(async () => {
    const { synthesize: synthesizeStack } = await import('./synth.mjs');
    return synthesizeStack();
  });
}

export async function listStacks() {
  return asResult(async () => {
    const { list } = await import('./synth.mjs');
    return list();
  });
}

export async function init(templateType, language, projectName) {
  return asResult(async () => {
    const { init: initProject } = await import('./init.mjs');
    return initProject({
      templateType: templateType ?? undefined,
      language: language ?? undefined,
      projectName: projectName ?? undefined,
    });
  });
}

export async function deploy() {
  return asResult(async () => {
    const { deploy: deployStack } = await import('./deploy.mjs');
    return deployStack();
  });
}

export async function diff() {
  return asResult(async () => {
    const { diff: diffStack } = await import('./diff.mjs');
    return diffStack();
  });
}

export async function destroy() {
  return asResult(async () => {
    const { destroy: destroyStack } = await import('./destroy.mjs');
    return destroyStack();
  });
}

export async function bootstrap() {
  return asResult(async () => {
    const { bootstrap: bootstrapEnvironment } = await import('./bootstrap.mjs');
    return bootstrapEnvironment();
  });
}

export async function version() {
  return asResult(async () => {
    const { default: awsCdkLibPackageJson } = await import('aws-cdk-lib/package.json', { with: { type: 'json' } });
    return awsCdkLibPackageJson.version;
  });
}
