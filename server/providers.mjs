import { SESv2Client, SendEmailCommand } from '@aws-sdk/client-sesv2';

function failure(kind, providerCode) {
  const safeCode = typeof providerCode === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(providerCode) ? providerCode : undefined;
  return Object.assign(new Error('Email provider request failed'), { kind, providerCode: safeCode });
}

export function sesProvider(from, configurationSet) {
  const client = new SESv2Client({ maxAttempts: 1, requestHandler: { requestTimeout: 15_000 } });
  return {
    name: 'ses',
    async send({ id, to, subject, text, html }) {
      try {
        const { MessageId } = await client.send(new SendEmailCommand({
          FromEmailAddress: from, Destination: { ToAddresses: [to] }, ConfigurationSetName: configurationSet,
          EmailTags: [{ Name: 'job', Value: id }], Content: { Simple: {
            Subject: { Data: subject, Charset: 'UTF-8' },
            Body: { Text: { Data: text, Charset: 'UTF-8' }, Html: { Data: html, Charset: 'UTF-8' } },
          } },
        }));
        return MessageId;
      } catch (error) {
        if (['TooManyRequestsException', 'LimitExceededException', 'ThrottlingException'].includes(error.name)) throw failure('retry', error.name);
        const code = error.$metadata?.httpStatusCode;
        if (code >= 400 && code < 500) throw failure('permanent', error.name);
        throw failure('ambiguous_provider_result', error.name);
      }
    },
  };
}

export function resendProvider(from, apiKey) {
  const headers = { Authorization: 'Bearer ' + apiKey, 'Content-Type': 'application/json' };
  return {
    name: 'resend',
    async send({ id, to, subject, text, html }) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST', headers: { ...headers, 'Idempotency-Key': id }, signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ from, to: [to], subject, text, html }),
      });
      if (response.status === 429 || response.status >= 500) throw failure('retry');
      if (!response.ok) throw failure('permanent');
      return (await response.json()).id;
    },
    async lookup(id) {
      const response = await fetch('https://api.resend.com/emails/' + encodeURIComponent(id), {
        headers, signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw failure('retry');
      const { last_event } = await response.json();
      return { delivered: 'delivered', bounced: 'bounced', complained: 'complained', failed: 'failed',
        delivery_delayed: 'delayed', suppressed: 'failed' }[last_event];
    },
  };
}
