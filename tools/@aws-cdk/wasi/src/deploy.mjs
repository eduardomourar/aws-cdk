import { synthesize } from './synth.mjs';
import { endpoint, deployTemplate } from './cfn-client.mjs';

export async function deploy() {
  const cfnEndpoint = endpoint();
  const { stackName, template } = await synthesize();

  const result = await deployTemplate(cfnEndpoint, stackName, template, 'wasip2-deploy');

  return { ...result, resourceCount: Object.keys(template.Resources).length };
}
