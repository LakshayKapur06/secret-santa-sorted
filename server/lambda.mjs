import { CognitoIdentityProviderClient, AdminGetUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { DynamoStore } from './dynamo.mjs';
import { createService } from './service.mjs';
import { createRouter } from './router.mjs';
import { createNotifications } from './notifications.mjs';
import { sesProvider, resendProvider } from './providers.mjs';

const { TABLE, POOL_ID, CLIENT_ID, APP_ORIGIN, EMAIL_MODE, EMAIL_FROM, SES_SET, RESEND_KEY, DELIVERY_TOPIC } = process.env;
const store = new DynamoStore(TABLE);
const service = createService(store);
const router = createRouter(service);

export async function api(event) {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  const sub = claims?.sub;
  const identity = claims?.token_use === 'access' && claims.client_id === CLIENT_ID &&
    typeof sub === 'string' && /^[a-f\d-]{36}$/i.test(sub) && claims.username
    ? { sub, username: claims.username } : null;
  const body = event.isBase64Encoded ? Buffer.from(event.body ?? '', 'base64').toString('utf8') : event.body;
  return router(event.requestContext?.http?.method, event.rawPath, body, identity);
}

const cognito = new CognitoIdentityProviderClient({ requestHandler: { requestTimeout: 10_000 } });
const provider = EMAIL_MODE === 'ses' ? sesProvider(EMAIL_FROM, SES_SET) :
  EMAIL_MODE === 'resend' ? resendProvider(EMAIL_FROM, RESEND_KEY) : undefined;
async function resolveEmail(sub, username) {
  let user;
  try {
    user = await cognito.send(new AdminGetUserCommand({ UserPoolId: POOL_ID, Username: username }));
  } catch (error) {
    if (error.name === 'UserNotFoundException') return undefined;
    throw error;
  }
  const fields = Object.fromEntries((user.UserAttributes ?? []).map(({ Name, Value }) => [Name, Value]));
  if (user.Enabled && fields.sub === sub && fields.email_verified === 'true') return fields.email;
}
const notifications = createNotifications({ store, provider, resolveEmail, origin: APP_ORIGIN });

export async function worker(event) {
  if (event.Records?.some(record => record.EventSource === 'aws:sns')) {
    for (const record of event.Records) {
      if (record.Sns?.TopicArn === DELIVERY_TOPIC) await notifications.sesEvent(JSON.parse(record.Sns.Message));
    }
    return;
  }
  if (event.Records?.some(record => record.eventSource === 'aws:dynamodb')) {
    for (const record of event.Records) {
      const pk = record.dynamodb?.Keys?.pk?.S;
      const sk = record.dynamodb?.Keys?.sk?.S;
      if (record.eventName === 'INSERT' && pk?.startsWith('event#') && sk === 'outbox') {
        await notifications.publishEvent(pk, sk);
      }
    }
    return;
  }
  if (event.source !== 'secret-santa.scheduler') return;
  const work = await store.due('group', Date.now(), 30);
  for (let offset = 0; offset < work.length; offset += 5) {
    await Promise.all(work.slice(offset, offset + 5).map(async group => {
      try { await service.tick(group.id); } catch (error) { console.warn('Scheduled exchange deferred', { error: error.name }); }
    }));
  }
  await notifications.publishPending();
  await notifications.sendPending();
}
