import { synthesize } from './synth.mjs';
import { endpoint, extractTag, callCloudFormation, pollUntilSettled } from './cfn-client.mjs';

export async function destroy() {
  const cfnEndpoint = endpoint();
  const { stackName } = await synthesize();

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
