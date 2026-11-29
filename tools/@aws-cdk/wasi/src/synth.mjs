import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, Duration, Stack } from 'aws-cdk-lib/core';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { SqsSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { Queue } from 'aws-cdk-lib/aws-sqs';
import workshopContext from './workshop-context.json' with { type: 'json' };

function buildApp(outdir) {
  const app = new App({
    autoSynth: false,
    outdir,
    performanceReporting: false,
    treeMetadata: false,
    builtinCloudFormationValidation: false,
    context: workshopContext,
  });
  const stack = new Stack(app, 'CdkTsWorkshopStack');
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

export async function synthesize() {
  return withTempOutdir(async (outdir) => {
    const app = buildApp(outdir);
    const assembly = app.synth();
    const artifact = assembly.getStackByName('CdkTsWorkshopStack');
    const templatePath = join(assembly.directory, artifact.templateFile);
    const template = await readFile(templatePath, 'utf8');

    return {
      stackName: artifact.stackName,
      template: JSON.parse(template),
    };
  });
}

export async function list() {
  return withTempOutdir(async (outdir) => {
    const app = buildApp(outdir);
    const assembly = app.synth();
    return assembly.stacks.map((stack) => stack.stackName);
  });
}
