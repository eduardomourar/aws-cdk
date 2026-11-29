import { getEnvironment } from 'wasi:cli/environment@0.2.12';

const MAX_POLL_ATTEMPTS = 20;
const POLL_INTERVAL_MS = 100;

// `cdk deploy`/`cdk bootstrap` always request every capability unconditionally,
// since CloudFormation ignores ones a template doesn't need but rejects a
// template needing one that's missing.
const DEFAULT_CAPABILITIES = ['CAPABILITY_IAM', 'CAPABILITY_NAMED_IAM', 'CAPABILITY_AUTO_EXPAND'];

function capabilityParams(capabilities) {
  return Object.fromEntries(capabilities.map((capability, index) => [`Capabilities.member.${index + 1}`, capability]));
}

export function env(name) {
  const entry = getEnvironment().find(([key]) => key === name);
  return entry?.[1];
}

export function endpoint() {
  const value = env('CFN_ENDPOINT');
  if (!value) {
    throw new Error('CFN_ENDPOINT must be set to the CloudFormation-compatible endpoint to use');
  }
  return value;
}

export function extractTag(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`));
  return match?.[1];
}

export function extractCdata(xml, tag) {
  const match = xml.match(new RegExp(`<${tag}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${tag}>`));
  return match?.[1];
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callCloudFormation(cfnEndpoint, params) {
  const body = new URLSearchParams(params).toString();
  const response = await fetch(cfnEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
  });
  const text = await response.text();
  if (!response.ok) {
    throw new Error(`CloudFormation ${params.Action} failed: ${extractTag(text, 'Message') ?? text}`);
  }
  return text;
}

export async function pollUntilSettled(poll, isPending) {
  for (let attempt = 0; attempt < MAX_POLL_ATTEMPTS; attempt += 1) {
    const status = await poll();
    if (!isPending(status)) {
      return status;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error('Timed out waiting for CloudFormation to settle');
}

/**
 * Runs the CreateChangeSet -> poll -> ExecuteChangeSet -> poll sequence
 * `cdk deploy` and `cdk bootstrap` both use to create or update a stack.
 */
export async function deployTemplate(cfnEndpoint, stackName, template, changeSetPrefix) {
  const changeSetName = `${changeSetPrefix}-${Date.now()}`;

  const createResponse = await callCloudFormation(cfnEndpoint, {
    Action: 'CreateChangeSet',
    StackName: stackName,
    ChangeSetName: changeSetName,
    ChangeSetType: 'CREATE',
    TemplateBody: JSON.stringify(template),
    ...capabilityParams(DEFAULT_CAPABILITIES),
  });
  const changeSetId = extractTag(createResponse, 'Id');

  const changeSetStatus = await pollUntilSettled(
    async () => {
      const response = await callCloudFormation(cfnEndpoint, {
        Action: 'DescribeChangeSet',
        StackName: stackName,
        ChangeSetName: changeSetName,
      });
      return extractTag(response, 'Status');
    },
    (status) => status === 'CREATE_IN_PROGRESS' || status === 'CREATE_PENDING',
  );
  if (changeSetStatus !== 'CREATE_COMPLETE') {
    throw new Error(`ChangeSet did not complete: ${changeSetStatus}`);
  }

  await callCloudFormation(cfnEndpoint, {
    Action: 'ExecuteChangeSet',
    StackName: stackName,
    ChangeSetName: changeSetName,
  });

  const stackStatus = await pollUntilSettled(
    async () => {
      const response = await callCloudFormation(cfnEndpoint, {
        Action: 'DescribeStacks',
        StackName: stackName,
      });
      return extractTag(response, 'StackStatus');
    },
    (status) => status.endsWith('_IN_PROGRESS'),
  );

  return { stackName, changeSetId, changeSetStatus, stackStatus };
}
