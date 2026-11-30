import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, Duration, Stack } from 'aws-cdk-lib/core';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { SqsSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import workshopContext from './workshop-context.json' with { type: 'json' };

const FIXED_STACK_NAME = 'CdkTsWorkshopStack';

function buildApp(outdir) {
  const app = new App({
    autoSynth: false,
    outdir,
    performanceReporting: false,
    treeMetadata: false,
    builtinCloudFormationValidation: false,
    context: workshopContext,
  });
  const stack = new Stack(app, FIXED_STACK_NAME);
  const queue = new Queue(stack, 'CdkTsWorkshopQueue', {
    visibilityTimeout: Duration.seconds(300),
  });
  const topic = new Topic(stack, 'CdkTsWorkshopTopic');
  topic.addSubscription(new SqsSubscription(queue));
  return app;
}

async function withTempOutdir(fn) {
  const outdir = await mkdtemp(join(tmpdir(), 'cdk-wasi-synth-'));
  try {
    return await fn(outdir);
  } finally {
    await rm(outdir, { recursive: true, force: true });
  }
}

// Mirrors the `STACKS..` positional argument `cdk synth`/`cdk ls` take in
// the real CLI: this app only ever has the one fixed stack (see
// `buildApp`), so the only thing a selector can do here is match it or
// not — but a caller asking for the wrong stack by name should still get a
// real error, not a silent fallback to the fixed stack.
export async function synthesize(stackName) {
  return withTempOutdir(async (outdir) => {
    const app = buildApp(outdir);
    const assembly = app.synth();
    const artifact = assembly.getStackByName(stackName ?? FIXED_STACK_NAME);
    const templatePath = join(assembly.directory, artifact.templateFile);
    const template = await readFile(templatePath, 'utf8');

    return {
      stackName: artifact.stackName,
      template: JSON.parse(template),
    };
  });
}

export async function list(stackName) {
  return withTempOutdir(async (outdir) => {
    const app = buildApp(outdir);
    const assembly = app.synth();
    const stackNames = assembly.stacks.map((stack) => stack.stackName);
    if (stackName === undefined) {
      return stackNames;
    }
    if (!stackNames.includes(stackName)) {
      throw new Error(`no stack found matching ${JSON.stringify(stackName)}`);
    }
    return [stackName];
  });
}
