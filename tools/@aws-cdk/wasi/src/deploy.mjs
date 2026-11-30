import { synthesize } from './synth.mjs';
import { endpoint, deployTemplate } from './cfn-client.mjs';

// Mirrors the `STACKS..` positional argument `cdk deploy` takes in the
// real CLI.
export async function deploy(stackName) {
  const cfnEndpoint = endpoint();
  const { stackName: resolvedStackName, template } = await synthesize(stackName);

  const result = await deployTemplate(cfnEndpoint, resolvedStackName, template, 'wasip2-deploy');

  return { ...result, resourceCount: Object.keys(template.Resources).length };
}
