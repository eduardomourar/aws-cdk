import { createServer } from 'node:http';

const XMLNS = 'https://cloudformation.amazonaws.com/doc/2010-05-15/';

function xml(action, resultXml) {
  return `<${action}Response xmlns="${XMLNS}">`
    + `<${action}Result>${resultXml}</${action}Result>`
    + `<ResponseMetadata><RequestId>${crypto.randomUUID()}</RequestId></ResponseMetadata>`
    + `</${action}Response>`;
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (char) => ({
    '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;',
  }[char]));
}

async function readBody(req) {
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function requiredCapabilities(template) {
  const iamResources = Object.values(template.Resources ?? {})
    .filter((resource) => resource.Type.startsWith('AWS::IAM::'));
  if (iamResources.length === 0) {
    return [];
  }
  const hasExplicitName = iamResources.some((resource) => (
    Object.keys(resource.Properties ?? {}).some((key) => key.endsWith('Name'))
  ));
  return hasExplicitName ? ['CAPABILITY_NAMED_IAM'] : ['CAPABILITY_IAM'];
}

function providedCapabilities(params) {
  const capabilities = [];
  for (let index = 1; params.has(`Capabilities.member.${index}`); index += 1) {
    capabilities.push(params.get(`Capabilities.member.${index}`));
  }
  return capabilities;
}

/**
 * Starts an in-memory CloudFormation stand-in implementing just enough of the
 * Query API (CreateChangeSet, DescribeChangeSet, ExecuteChangeSet,
 * DescribeStacks, GetTemplate, DeleteStack) to exercise create-stack deploy,
 * diff, and destroy flows, with changesets and stacks settling to a terminal
 * status after a short delay to force callers to poll, like the real
 * service does. CreateChangeSet also rejects a template with IAM resources
 * if the caller didn't request the capability it needs, like the real
 * service does.
 */
export function startMockCloudFormation({ settleDelayMs = 150 } = {}) {
  const stacks = new Map();
  const changeSets = new Map();

  function handleCreateChangeSet(params) {
    const stackName = params.get('StackName');
    const changeSetName = params.get('ChangeSetName');
    const template = JSON.parse(params.get('TemplateBody'));
    const missing = requiredCapabilities(template).filter((c) => !providedCapabilities(params).includes(c));
    if (missing.length > 0) {
      throw new Error(`Requires capabilities : [${missing.join(', ')}]`);
    }
    const id = `arn:aws:cloudformation:local:000000000000:changeSet/${changeSetName}/${crypto.randomUUID()}`;
    const stackId = stacks.get(stackName)?.stackId
      ?? `arn:aws:cloudformation:local:000000000000:stack/${stackName}/${crypto.randomUUID()}`;

    const changes = Object.entries(template.Resources ?? {}).map(([logicalId, resource]) => ({
      logicalId, resourceType: resource.Type,
    }));

    changeSets.set(changeSetName, { id, stackName, stackId, status: 'CREATE_IN_PROGRESS', changes, template });
    setTimeout(() => {
      const changeSet = changeSets.get(changeSetName);
      if (changeSet) {
        changeSet.status = 'CREATE_COMPLETE';
      }
    }, settleDelayMs);

    return xml('CreateChangeSet', `<Id>${escapeXml(id)}</Id><StackId>${escapeXml(stackId)}</StackId>`);
  }

  function handleDescribeChangeSet(params) {
    const id = params.get('ChangeSetName');
    const changeSet = changeSets.get(id);
    if (!changeSet) {
      throw new Error(`ChangeSet not found: ${id}`);
    }
    const changesXml = changeSet.changes.map(({ logicalId, resourceType }) => (
      `<member><ResourceChange><Action>Add</Action>`
      + `<LogicalResourceId>${escapeXml(logicalId)}</LogicalResourceId>`
      + `<ResourceType>${escapeXml(resourceType)}</ResourceType></ResourceChange></member>`
    )).join('');
    return xml('DescribeChangeSet', `<Status>${changeSet.status}</Status>`
      + `<StackName>${escapeXml(changeSet.stackName)}</StackName>`
      + `<Changes>${changesXml}</Changes>`);
  }

  function handleExecuteChangeSet(params) {
    const id = params.get('ChangeSetName');
    const changeSet = changeSets.get(id);
    if (!changeSet) {
      throw new Error(`ChangeSet not found: ${id}`);
    }
    if (changeSet.status !== 'CREATE_COMPLETE') {
      throw new Error(`ChangeSet is not executable, status is ${changeSet.status}`);
    }

    const existing = stacks.get(changeSet.stackName);
    const isUpdate = existing !== undefined;
    stacks.set(changeSet.stackName, {
      stackId: changeSet.stackId,
      status: isUpdate ? 'UPDATE_IN_PROGRESS' : 'CREATE_IN_PROGRESS',
      template: changeSet.template,
    });
    setTimeout(() => {
      const stack = stacks.get(changeSet.stackName);
      if (stack) {
        stack.status = isUpdate ? 'UPDATE_COMPLETE' : 'CREATE_COMPLETE';
      }
    }, settleDelayMs);

    return xml('ExecuteChangeSet', '');
  }

  function handleDescribeStacks(params) {
    const stackName = params.get('StackName');
    const stack = stacks.get(stackName);
    if (!stack) {
      throw new Error(`Stack with id ${stackName} does not exist`);
    }
    return xml('DescribeStacks', '<Stacks><member>'
      + `<StackName>${escapeXml(stackName)}</StackName>`
      + `<StackId>${escapeXml(stack.stackId)}</StackId>`
      + `<StackStatus>${stack.status}</StackStatus>`
      + '</member></Stacks>');
  }

  function handleGetTemplate(params) {
    const stackName = params.get('StackName');
    const stack = stacks.get(stackName);
    if (!stack) {
      throw new Error(`Stack with id ${stackName} does not exist`);
    }
    return xml('GetTemplate', `<TemplateBody><![CDATA[${JSON.stringify(stack.template)}]]></TemplateBody>`);
  }

  function handleDeleteStack(params) {
    const stackName = params.get('StackName');
    const stack = stacks.get(stackName);
    if (!stack) {
      return xml('DeleteStack', '');
    }
    stack.status = 'DELETE_IN_PROGRESS';
    setTimeout(() => {
      stacks.delete(stackName);
    }, settleDelayMs);
    return xml('DeleteStack', '');
  }

  const actions = {
    CreateChangeSet: handleCreateChangeSet,
    DescribeChangeSet: handleDescribeChangeSet,
    ExecuteChangeSet: handleExecuteChangeSet,
    DescribeStacks: handleDescribeStacks,
    GetTemplate: handleGetTemplate,
    DeleteStack: handleDeleteStack,
  };

  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    const params = new URLSearchParams(body);
    const action = params.get('Action');
    const handler = actions[action];
    try {
      if (!handler) {
        throw new Error(`Unsupported CloudFormation action: ${action}`);
      }
      const responseXml = handler(params);
      res.writeHead(200, { 'content-type': 'text/xml' });
      res.end(responseXml);
    } catch (error) {
      res.writeHead(400, { 'content-type': 'text/xml' });
      res.end(`<ErrorResponse><Error><Message>${escapeXml(error.message)}</Message></Error></ErrorResponse>`);
    }
  });

  return new Promise((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolvePromise({
        url: `http://127.0.0.1:${port}/`,
        stop: () => new Promise((resolveStop) => server.close(resolveStop)),
      });
    });
  });
}

// Lets this file run standalone in its own process — needed when a caller
// makes synchronous, worker-blocking WASI calls (e.g. a `jco transpile`
// component running in "sync"/"jspi" mode) from the same Node process:
// blocking the main thread would also block this server's event loop if it
// ran in-process, deadlocking the request against itself.
if (import.meta.url === `file://${process.argv[1]}`) {
  const mock = await startMockCloudFormation();
  process.stdout.write(`${mock.url}\n`);
  process.on('SIGTERM', () => mock.stop().then(() => process.exit(0)));
}
