import { readFile } from 'node:fs/promises';
import { CognitoIdentityProviderClient, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoStore } from '../server/dynamo.mjs';

try {
  const address = process.env.SANTA_TEST_EMAIL;
  const groupId = process.env.SANTA_TEST_GROUP;
  if (!address || !groupId) throw new Error('Set SANTA_TEST_EMAIL and SANTA_TEST_GROUP for a consenting cloud test account.');
  const deployment = JSON.parse(await readFile('.local/aws-deployment.json', 'utf8'));
  process.env.AWS_REGION = deployment.region;
  const cognito = new CognitoIdentityProviderClient({ region: deployment.region });
  const result = await cognito.send(new AdminGetUserCommand({ UserPoolId: deployment.data.Pool, Username: address }));
  const attrs = Object.fromEntries((result.UserAttributes ?? []).map(({ Name, Value }) => [Name, Value]));
  if (!result.Enabled || !attrs.sub || attrs.email_verified !== 'true') throw new Error('The test account must have a verified address.');
  const store = new DynamoStore(deployment.data.Table);
  const notices = await store.query('user#' + attrs.sub, 'notice#');
  const items = [];
  for (const notice of notices.filter(item => item.groupId === groupId)) {
    const id = notice.sk.split('#').at(-1);
    const job = await store.get('mail#' + id, 'delivery');
    if (job) items.push({ type: notice.type, provider: job.provider, status: job.status, attempts: job.attempts,
      acceptedAt: job.acceptedAt, providerEventAt: job.eventAt, providerCode: job.providerCode });
  }
  console.log(JSON.stringify({ region: deployment.region, notificationsWithDeliveryJobs: items }, null, 2));
} catch (error) {
  console.error(error.name === 'Error' ? error.message : 'Delivery inspection did not complete: ' + error.name);
  process.exitCode = 1;
}
