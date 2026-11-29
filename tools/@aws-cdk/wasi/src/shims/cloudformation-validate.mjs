// Stands in for `@aws/cloudformation-validate`'s native WASM-backed engine.
// `src/synth.mjs` always sets `builtinCloudFormationValidation: false`, so
// this engine is never actually invoked — only its module needs to resolve.
function unimplemented() {
  throw new Error('@aws/cloudformation-validate is not available in this environment');
}

export function version() {
  return 'stubbed';
}

export class TemplateContent {
  constructor() {
    unimplemented();
  }
}

export class CompositeEngine {
  constructor() {
    unimplemented();
  }
}

export default { version, TemplateContent, CompositeEngine };
