import bootstrapTemplate from './bootstrap-template.json' with { type: 'json' };
import { endpoint, deployTemplate } from './cfn-client.mjs';

const BOOTSTRAP_STACK_NAME = 'CDKToolkit';

export async function bootstrap() {
  const cfnEndpoint = endpoint();

  const result = await deployTemplate(cfnEndpoint, BOOTSTRAP_STACK_NAME, bootstrapTemplate, 'wasip2-bootstrap');

  return { ...result, resourceCount: Object.keys(bootstrapTemplate.Resources).length };
}
