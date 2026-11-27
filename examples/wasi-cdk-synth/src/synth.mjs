import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { App, Duration, Stack } from 'aws-cdk-lib/core';
import { Topic } from 'aws-cdk-lib/aws-sns';
import { SqsSubscription } from 'aws-cdk-lib/aws-sns-subscriptions';
import { Queue } from 'aws-cdk-lib/aws-sqs';

export async function synthesize() {
  const outdir = await mkdtemp(join(tmpdir(), 'cdk-wasi-synth-'));
  try {
    const app = new App({
      autoSynth: false,
      outdir,
      performanceReporting: false,
      treeMetadata: false,
      builtinCloudFormationValidation: false,
    });
    const stack = new Stack(app, 'CdkWorkshopStack');
    const queue = new Queue(stack, 'CdkWorkshopQueue', {
      visibilityTimeout: Duration.seconds(300),
    });
    const topic = new Topic(stack, 'CdkWorkshopTopic');
    topic.addSubscription(new SqsSubscription(queue));

    const assembly = app.synth();
    const artifact = assembly.getStackByName(stack.stackName);
    const templatePath = join(assembly.directory, artifact.templateFile);
    const template = await readFile(templatePath, 'utf8');

    return {
      stackName: artifact.stackName,
      template: JSON.parse(template),
    };
  } finally {
    await rm(outdir, { recursive: true, force: true });
  }
}
