import { synthesize } from './synth.mjs';
import { endpoint, extractTag, callCloudFormation, pollUntilSettled } from './cfn-client.mjs';

// Mirrors the `STACKS..` positional argument `cdk destroy` takes in the
// real CLI.
export async function destroy(selectedStackName) {
  const cfnEndpoint = endpoint();
  const { stackName } = await synthesize(selectedStackName);

  await callCloudFormation(cfnEndpoint, { Action: 'DeleteStack', StackName: stackName });

  const stackStatus = await pollUntilSettled(
    async () => {
      try {
        const response = await callCloudFormation(cfnEndpoint, { Action: 'DescribeStacks', StackName: stackName });
        return extractTag(response, 'StackStatus');
      } catch (error) {
        if (error.message.includes('does not exist')) {
          return 'DELETE_COMPLETE';
        }
        throw error;
      }
    },
    (status) => status === 'DELETE_IN_PROGRESS',
  );

  return { stackName, stackStatus };
}
