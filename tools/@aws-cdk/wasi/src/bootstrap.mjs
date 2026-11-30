import bootstrapTemplate from './bootstrap-template.json' with { type: 'json' };
import { endpoint, deployTemplate } from './cfn-client.mjs';

const DEFAULT_TOOLKIT_STACK_NAME = 'CDKToolkit';

// Mirrors the `--toolkit-stack-name` flag `cdk bootstrap` takes in the
// real CLI, to deploy the bootstrap stack under a name other than the
// default `CDKToolkit`.
export async function bootstrap(toolkitStackName) {
  const cfnEndpoint = endpoint();
  const stackName = toolkitStackName ?? DEFAULT_TOOLKIT_STACK_NAME;

  const result = await deployTemplate(cfnEndpoint, stackName, bootstrapTemplate, 'wasip2-bootstrap');

  return { ...result, resourceCount: Object.keys(bootstrapTemplate.Resources).length };
}
