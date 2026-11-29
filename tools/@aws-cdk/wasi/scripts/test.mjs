import assert from 'node:assert/strict';
import { synthesize } from '../src/synth.mjs';

const { stackName, template } = await synthesize();
assert.equal(stackName, 'CdkTsWorkshopStack');

const resourceTypes = Object.values(template.Resources).map((resource) => resource.Type);
assert(resourceTypes.includes('AWS::SQS::Queue'));
assert(resourceTypes.includes('AWS::SNS::Topic'));
assert(resourceTypes.includes('AWS::SNS::Subscription'));
assert(resourceTypes.includes('AWS::SQS::QueuePolicy'));
assert(Object.values(template.Resources).some((resource) =>
  resource.Type === 'AWS::SQS::Queue' && resource.Properties?.VisibilityTimeout === 300));

console.log('Workshop starter synthesis passed');
