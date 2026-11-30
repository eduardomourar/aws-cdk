import { synthesize } from './synth.mjs';
import { endpoint, extractCdata, callCloudFormation } from './cfn-client.mjs';

async function fetchDeployedTemplate(cfnEndpoint, stackName) {
  try {
    const response = await callCloudFormation(cfnEndpoint, { Action: 'GetTemplate', StackName: stackName });
    const templateBody = extractCdata(response, 'TemplateBody');
    return templateBody ? JSON.parse(templateBody) : {};
  } catch (error) {
    if (error.message.includes('does not exist')) {
      return {};
    }
    throw error;
  }
}

function diffTemplates(deployed, local) {
  const deployedResources = deployed.Resources ?? {};
  const localResources = local.Resources ?? {};
  const adds = [];
  const removes = [];
  const modifies = [];

  for (const logicalId of Object.keys(localResources)) {
    if (!(logicalId in deployedResources)) {
      adds.push(logicalId);
    } else if (JSON.stringify(deployedResources[logicalId]) !== JSON.stringify(localResources[logicalId])) {
      modifies.push(logicalId);
    }
  }
  for (const logicalId of Object.keys(deployedResources)) {
    if (!(logicalId in localResources)) {
      removes.push(logicalId);
    }
  }
  return { adds, removes, modifies };
}

// Mirrors the `STACKS..` positional argument `cdk diff` takes in the real
// CLI.
export async function diff(selectedStackName) {
  const cfnEndpoint = endpoint();
  const { stackName, template } = await synthesize(selectedStackName);
  const deployedTemplate = await fetchDeployedTemplate(cfnEndpoint, stackName);
  const { adds, removes, modifies } = diffTemplates(deployedTemplate, template);

  return {
    stackName,
    adds,
    removes,
    modifies,
    hasChanges: adds.length > 0 || removes.length > 0 || modifies.length > 0,
  };
}
