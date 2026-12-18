import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MemoryStore, put } from '../server/store.mjs';
import { createService } from '../server/service.mjs';
import { createNotifications } from '../server/notifications.mjs';
import { describe, renderEmail } from '../server/notification-content.mjs';

async function fixture(send, email = 'fixture@example.invalid', optedIn = true, dailyEmailLimit) {
  const people = [
    { name: 'Avery', sub: randomUUID(), username: 'fixture-avery' },
    { name: 'Rowan', sub: randomUUID(), username: 'fixture-rowan' },
  ];
  let now = Date.now();
  const clock = () => now;
  const store = new MemoryStore();
  const service = createService(store, clock);
  const provider = { name: 'ses', send };
  const notes = createNotifications({ store, provider, resolveEmail: async () => email,
    origin: 'https://santa.example', clock, dailyEmailLimit });
  const [owner, guest] = people;
  await service.saveProfile(owner, { name: owner.name, prefs: { updates: optedIn } });
  await service.saveProfile(guest, { name: guest.name });
  const group = await service.create(owner.sub, { name: 'Test <exchanges>', timeZone: 'UTC',
    joinAt: now + 86_400_000, withdrawAt: now + 86_400_000, giftAt: now + 172_800_000 });
  return { store, service, group, notes, owner, guest, clock, advance: millis => { now += millis; } };
}

test('every requested email event has responsive HTML, plaintext and app links without recipient identity', () => {
  const types = ['registered', 'assignment', 'reassigned', 'request', 'requestReceipt', 'approved', 'rejected', 'reminder'];
  for (const type of types) {
    const notice = describe(type, 'example');
    assert.ok(notice.category);
    const message = renderEmail({ ...notice, groupName: '<script>Winter</script>' }, 'https://santa.example');
    assert.match(message.html, /<meta name="viewport"/);
    assert.match(message.html, /&lt;script&gt;Winter/);
    assert.doesNotMatch(message.html, /<script>/);
    assert.match(message.text, /https:\/\/santa\.example/);
    if (type === 'assignment' || type === 'reassigned') assert.match(message.text, /groups\/example\/reveal/);
  }
});

test('outbox projection and sending deduplicate under repeated workers; SES delivery differs from acceptance', async () => {
  const sent = [];
  const { store, notes, service, group, owner, guest } = await fixture(async message => {
    sent.push(message);
    return 'provider-accepted';
  });
  await service.join(guest.sub, group.invite, {});
  await service.close(owner.sub, group.id);
  await Promise.all([notes.publishPending(), notes.publishPending(), notes.publishPending()]);
  const inbox = await service.notifications(owner.sub);
  assert.equal(inbox.items.filter(item => item.type === 'assignment').length, 1);
  await Promise.all([notes.sendPending(), notes.sendPending(), notes.sendPending()]);
  assert.equal(sent.length, 2);
  assert.equal(sent.filter(message => message.text.includes('/reveal')).length, 1);
  assert.ok(sent.every(message => message.to === 'fixture@example.invalid' && !message.text.includes('Rowan')));
  const { id } = sent[0];
  const delivered = () => store.get('mail#' + id, 'delivery');
  assert.equal((await delivered()).status, 'accepted');
  await notes.sesEvent({ eventType: 'Delivery', mail: { tags: { job: [id] }, messageId: 'unrelated' } });
  assert.equal((await delivered()).status, 'accepted');
  await notes.sesEvent({ eventType: 'Delivery', mail: { tags: { job: [id] }, messageId: 'provider-accepted' } });
  assert.equal((await delivered()).status, 'delivered');
  await notes.sesEvent({ eventType: 'Complaint', mail: { tags: { job: [id] }, messageId: 'provider-accepted' } });
  await notes.sesEvent({ eventType: 'Delivery', mail: { tags: { job: [id] }, messageId: 'provider-accepted' } });
  assert.equal((await delivered()).status, 'complained');
});

test('SES receipts correlate before acceptance; only permanent bounces suppress subsequent mail', async () => {
  let current;
  const sent = [];
  const { notes, store, service, group, owner, guest, advance, clock } = await fixture(async ({ id }) => {
    sent.push(id);
    const messageId = 'accepted-' + id;
    const mail = { tags: { job: [id] }, messageId };
    if (sent.length === 1) {
      await notes.sesEvent({ eventType: 'DeliveryDelay', mail });
      await notes.sesEvent({ eventType: 'Bounce', mail: { ...mail, messageId: 'unrelated' }, bounce: { bounceType: 'Transient' } });
      current = await store.get('mail#' + id, 'delivery');
      assert.equal(current.status, 'delayed');
      await notes.sesEvent({ eventType: 'Bounce', mail, bounce: { bounceType: 'Transient' } });
    }
    return messageId;
  });
  await notes.publishPending();
  await notes.sendPending();
  let job = await store.get(current.pk, current.sk);
  assert.equal(job.status, 'bounced');
  assert.equal(job.messageId, 'accepted-' + sent[0]);
  assert.equal(await store.get(job.addressKey, 'suppression'), undefined);
  await service.join(guest.sub, group.invite, {});
  await service.close(owner.sub, group.id);
  await notes.publishPending();
  await notes.sendPending();
  assert.equal(sent.length, 2);
  const mail = { tags: { job: [sent[1]] }, messageId: 'accepted-' + sent[1] };
  await notes.sesEvent({ eventType: 'Rendering Failure', mail });
  assert.equal((await store.get('mail#' + sent[1], 'delivery')).status, 'failed');
  await notes.sesEvent({ eventType: 'Bounce', mail, bounce: { bounceType: 'Permanent' } });
  job = await store.get('mail#' + sent[1], 'delivery');
  assert.equal(job.status, 'bounced');
  assert.equal((await store.get(job.addressKey, 'suppression')).status, 'bounced');
  await service.create(owner.sub, { name: 'Post-bounce fixture', timeZone: 'UTC', joinAt: clock() + 86_400_000,
    withdrawAt: clock() + 86_400_000, giftAt: clock() + 172_800_000 });
  await notes.publishPending();
  advance(60_000);
  await notes.sendPending();
  assert.equal(sent.length, 2);
});

test('a throttled send retries; ambiguous outcomes do not resend or block an exchange', async () => {
  let attempts = 0;
  const { service, store, group, owner, notes, advance, guest, clock } = await fixture(async () => {
    attempts++;
    if (attempts === 1) throw Object.assign(new Error(), { kind: 'retry' });
    throw new Error('ambiguous mock transport failure');
  });
  await notes.publishPending();
  await notes.sendPending();
  assert.equal((await store.due('mail', clock() + 60_000, 10))[0].status, 'retry');
  await notes.sendPending();
  assert.equal(attempts, 1);
  advance(60_000);
  await notes.sendPending();
  advance(600_000);
  await notes.sendPending();
  assert.equal(attempts, 2);
  await service.join(guest.sub, group.invite, {});
  assert.equal((await service.close(owner.sub, group.id)).status, 'DRAWN');
  await notes.publishPending();
  assert.ok((await service.notifications(owner.sub)).items.some(item => item.type === 'assignment'));
});

test('a crash after claiming a send resolves to unconfirmed without a possible duplicate', async () => {
  const { store, notes, clock } = await fixture(async () => assert.fail('An expired sending job must not resend.'));
  await notes.publishPending();
  const [job] = await store.due('mail', clock(), 10);
  await store.write([put({ ...job, status: 'sending' }, job.rev)]);
  await notes.sendPending();
  assert.equal((await store.get(job.pk, job.sk)).status, 'unconfirmed');
});

test('opted-out and unverified users retain their private inbox without sending mail', async () => {
  for (const [address, optedIn] of [[undefined, true], ['fixture@example.invalid', false]]) {
    const { service, notes, owner } = address
      ? await fixture(async () => assert.fail(), address, optedIn)
      : await fixture(async () => assert.fail(), null, optedIn);
    await notes.publishPending();
    await notes.sendPending();
    assert.equal((await service.notifications(owner.sub)).items.length, 1);
  }
});

test('concurrent workers share the daily mail limit without limiting the private inbox', async () => {
  const sent = [];
  const { notes, owner, guest, service, group, store } = await fixture(async message => {
    sent.push(message);
    return 'provider-accepted';
  }, 'fixture@example.invalid', true, 1);
  await service.join(guest.sub, group.invite, {});
  await service.close(owner.sub, group.id);
  await Promise.all([notes.publishPending(), notes.publishPending()]);
  await Promise.all([notes.sendPending(), notes.sendPending()]);
  assert.equal(sent.length, 1);
  const { items } = await service.notifications(owner.sub);
  assert.equal(items.filter(item => ['registered', 'assignment'].includes(item.type)).length, 2);
  const deliveries = await Promise.all(items.filter(item => ['registered', 'assignment'].includes(item.type))
    .map(item => store.get('mail#' + item.id.split('#')[1], 'delivery')));
  assert.ok(deliveries.some(job => job.failure === 'daily_limit'));
});
