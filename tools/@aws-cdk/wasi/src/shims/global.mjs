// `aws-cdk-lib/core/lib/app.js` references bare `global` (a CJS/Node
// convention) at module top level; StarlingMonkey only defines `globalThis`.
export default globalThis;
