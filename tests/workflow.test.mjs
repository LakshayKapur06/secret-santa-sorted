import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { MemoryStore } from '../server/store.mjs';
import { createService } from '../server/service.mjs';
import { createRouter } from '../server/router.mjs';
import { createNotifications } from '../server/notifications.mjs';

const day = 86_400_000;
const reject = (fn, status) => assert.rejects(fn, error => error.status === status);

async function fixture(count = 4, participates = true) {
  const store = new MemoryStore();
  let now = Date.now();
  const clock = () => now;
  const service = createService(store, clock);
  const route = createRouter(service);
  const notices = createNotifications({ store, clock, origin: 'https://santa.example' });
  const people = ['Avery', 'Rowan', 'Noel', 'Ivy', 'Holly', 'Outside'].map(name => ({
    sub: randomUUID(), username: name.toLowerCase(), name,
  }));
  for (const person of people) await service.saveProfile(person, { name: person.name });
  const [owner, ...others] = people;
  const group = await service.create(owner.sub, { name: 'The Christmas Gang', joinAt: now + day,
    withdrawAt: now + 2 * day, giftAt: now + 4 * day, timeZone: 'Asia/Kolkata', budget: 1000, currency: 'INR', participates });
  const active = participates ? [owner] : [];
  for (const person of others.slice(0, count - active.length)) {
    await service.join(person.sub, group.invite, {});
    active.push(person);
  }
  return { route, service, notices, active, owner, group, store, others, clock, setTime: at => { now = at; } };
}

test('invitation preview is limited; join, duplicate join, revocation and deadline are enforced', async () => {
  const { service, group, owner, others, setTime } = await fixture(2);
  assert.deepEqual(Object.keys(await service.preview(group.invite)).sort(), ['budget', 'currency', 'giftAt', 'joinAt', 'name', 'timeZone']);
  await service.join(others[0].sub, group.invite, {});
  assert.equal((await service.details(owner.sub, group.id)).participantCount, 2);
  const rotated = await service.invitation(owner.sub, group.id, true);
  assert.notEqual(rotated.invite, group.invite);
  await reject(service.join(others[1].sub, group.invite, {}), 404);
  await reject(service.preview('x'), 404);
  setTime(group.joinAt);
  await reject(service.join(others[1].sub, rotated.invite, {}), 410);
  assert.equal((await service.details(owner.sub, group.id)).canLeave, false);
});

test('browser CORS preflight returns an empty success response without requiring credentials', async () => {
  const { route } = await fixture(2);
  const response = await route('OPTIONS', '/profile', '', null);
  assert.equal(response.statusCode, 204);
  assert.equal(response.body, '');
});

test('exchange creation has a UTC daily limit and the dashboard can fetch older references', async () => {
  const { service, owner, others, clock, setTime } = await fixture();
  const day = 86_400_000;
  const create = () => service.create(owner.sub, { name: 'Cost-control fixture', timeZone: 'UTC',
    joinAt: clock() + day, withdrawAt: clock() + day, giftAt: clock() + 2 * day, currency: 'EUR' });
  for (let index = 0; index < 10; index++) await create();
  const pair = await Promise.allSettled([create(), create()]);
  assert.equal(pair.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(pair.find(result => result.status === 'rejected').reason.status, 429);
  setTime(clock() + day);
  for (let index = 0; index < 12; index++) await create();
  setTime(clock() + day);
  const nextGroup = await create();
  assert.equal(nextGroup.currency, 'EUR');
  const firstPage = await service.groupsPage(owner.sub);
  const secondPage = await service.groupsPage(owner.sub, firstPage.next);
  assert.equal(firstPage.items.length, 24);
  assert.equal(secondPage.items.length, 1);
  assert.equal(secondPage.next, null);
  assert.equal(new Set([...firstPage.items, ...secondPage.items].map(group => group.id)).size, 25);
  assert.deepEqual(await service.groupsPage(others.at(-1).sub, firstPage.next), { items: [], next: null });
});

test('an obsolete schedule cannot close a group early; scheduled draw runs once and freezes exclusions', async () => {
  const { service, group, owner, setTime, notices, active } = await fixture();
  const later = group.joinAt + day / 2;
  await service.configure(owner.sub, group.id, { joinAt: later });
  setTime(group.joinAt);
  await service.tick(group.id);
  assert.equal((await service.details(owner.sub, group.id)).status, 'REGISTRATION_OPEN');
  setTime(later);
  await Promise.all([service.tick(group.id), service.tick(group.id), service.close(owner.sub, group.id)]);
  const result = await service.reveal(owner.sub, group.id);
  assert.equal(result.version, 1);
  assert.deepEqual(await service.reveal(owner.sub, group.id), result);
  await reject(service.exclusions(owner.sub, group.id, { pairs: [] }), 409);
  await reject(service.configure(owner.sub, group.id, { joinAt: later + 1000 }), 409);
  await notices.publishPending();
  for (const person of active) assert.equal((await service.notifications(person.sub)).items.filter(item => item.type === 'assignment').length, 1);
});

test('early failed draw publishes zero assignments and delivers an organizer alert', async () => {
  const { service, group, owner, active, notices } = await fixture(2);
  await service.exclusions(owner.sub, group.id, { pairs: [[owner.sub, active[1].sub]] });
  assert.equal((await service.close(owner.sub, group.id)).status, 'DRAW_FAILED');
  await service.close(owner.sub, group.id);
  for (const person of active) await reject(service.reveal(person.sub, group.id), 409);
  await notices.publishPending();
  assert.equal((await service.notifications(owner.sub)).items.filter(item => item.type === 'drawFailed').length, 1);
  await service.exclusions(owner.sub, group.id, { pairs: [] });
  assert.equal((await service.close(owner.sub, group.id)).status, 'DRAWN');
});

test('pre-draw withdrawal removes exclusions and preserves the organizer role', async () => {
  const { service, group, owner, active } = await fixture();
  await service.exclusions(owner.sub, group.id, { pairs: [[owner.sub, active[1].sub]] });
  const next = await service.withdraw(owner.sub, group.id, {});
  assert.equal(next.isOrganizer, true);
  assert.equal(next.isParticipant, false);
  assert.equal(next.participantCount, 3);
  assert.deepEqual(next.exclusions, []);
});

test('the organizer cannot fetch other assignments, arbitrary wishlists or private notifications', async () => {
  const { service, route, group, owner, active, others, notices } = await fixture(3, false);
  const [participant] = active;
  const external = others.at(-1);
  const path = '/groups/' + group.id;
  assert.equal((await route('GET', path, '', null)).statusCode, 401);
  assert.equal((await route('GET', path, JSON.stringify({ sub: owner.sub, role: 'organizer' }), external)).statusCode, 404);
  assert.equal((await route('POST', path + '/draw', JSON.stringify({ owner: owner.sub }), participant)).statusCode, 403);
  await service.close(owner.sub, group.id);
  const organizerView = await service.details(owner.sub, group.id);
  assert.equal(organizerView.isOrganizer, true);
  assert.equal(organizerView.canReveal, false);
  assert.ok(!Object.hasOwn(organizerView, 'assignment'));
  await reject(service.reveal(owner.sub, group.id), 409);
  for (const actor of [owner, participant]) {
    assert.equal((await route('GET', path + '/my-assignment/' + participant.sub, '', actor)).statusCode, 404);
    assert.equal((await route('GET', path + '/wishlist/' + participant.sub, '', actor)).statusCode, 404);
  }
  await notices.publishPending();
  const notification = (await service.notifications(participant.sub)).items.find(item => item.type === 'assignment');
  assert.equal(notification.path, path + '/reveal');
  assert.equal((await route('PUT', '/notifications/' + encodeURIComponent(notification.id) + '/read', '', owner)).statusCode, 404);
  assert.equal((await route('PUT', '/notifications/' + encodeURIComponent(notification.id) + '/read', '', participant)).statusCode, 200);
  assert.equal((await service.notifications(participant.sub)).items.find(item => item.id === notification.id).read, true);
});

test('approved late request repairs once, alerts affected givers and revokes the former recipient wishlist', async () => {
  const { service, notices, group, owner, active, setTime } = await fixture(5);
  const leaving = active[1];
  for (const person of active) await service.saveWishlist(person.sub, group.id, { ideas: [{ label: 'Gift ' + person.name }] });
  await service.close(owner.sub, group.id);
  const before = new Map(await Promise.all(active.map(async person => [person.sub, await service.reveal(person.sub, group.id)])));
  setTime(group.withdrawAt);
  const repeated = await Promise.all(Array.from({ length: 3 }, () => service.withdraw(leaving.sub, group.id, { reason: 'Travel' })));
  assert.ok(repeated.every(item => item.request === 'pending'));
  assert.equal((await service.details(owner.sub, group.id)).participantCount, 5);
  await reject(service.decide(active[2].sub, group.id, leaving.sub, 'approve'), 403);
  await Promise.all([service.decide(owner.sub, group.id, leaving.sub, 'approve'),
    service.decide(owner.sub, group.id, leaving.sub, 'approve')]);
  await reject(service.reveal(leaving.sub, group.id), 404);
  await notices.publishPending();
  assert.equal((await service.notifications(owner.sub)).items.filter(item => item.type === 'request').length, 1);
  assert.equal((await service.notifications(leaving.sub)).items.filter(item => item.type === 'approved').length, 1);
  for (const person of active.filter(item => item.sub !== leaving.sub)) {
    const after = await service.reveal(person.sub, group.id);
    assert.equal(after.version, 2);
    assert.equal((await service.notifications(person.sub)).items.filter(item => item.type === 'reassigned').length,
      before.get(person.sub).recipient.name === after.recipient.name ? 0 : 1);
    assert.notEqual(after.recipient.name, leaving.name);
    assert.notEqual(after.recipient.wishlist.ideas[0].label, 'Gift ' + leaving.name);
  }
});

test('withdrawal during grace, rejection, impossible repair, and gifting reminders have consistent outcomes', async () => {
  const immediate = await fixture(4);
  await immediate.service.close(immediate.owner.sub, immediate.group.id);
  assert.deepEqual(await immediate.service.withdraw(immediate.active[1].sub, immediate.group.id, {}), { left: true });
  assert.equal((await immediate.service.details(immediate.owner.sub, immediate.group.id)).participantCount, 3);

  const { service, group, owner, setTime, active, notices } = await fixture(2);
  const person = active[1];
  await service.close(owner.sub, group.id);
  const before = await service.reveal(person.sub, group.id);
  assert.equal((await service.withdraw(person.sub, group.id, { reason: 'Travel' })).request, 'resolution');
  assert.equal((await service.details(owner.sub, group.id)).requests[0].reason, 'Travel');
  assert.deepEqual(await service.reveal(person.sub, group.id), before);
  setTime(group.withdrawAt);
  await service.decide(owner.sub, group.id, person.sub, 'reject');
  assert.deepEqual(await service.reveal(person.sub, group.id), before);
  setTime(group.giftAt - day);
  await Promise.all([service.tick(group.id), service.tick(group.id)]);
  await notices.publishPending();
  const organizerNotes = (await service.notifications(owner.sub)).items;
  assert.equal(organizerNotes.filter(item => item.type === 'repairOrganizer').length, 1);
  assert.equal(organizerNotes.filter(item => item.type === 'reminder').length, 1);
  assert.equal((await service.notifications(person.sub)).items.filter(item => item.type === 'rejected').length, 1);
  setTime(group.giftAt);
  assert.equal((await service.details(person.sub, group.id)).canLeave, false);
  await service.tick(group.id);
  assert.equal((await service.details(person.sub, group.id)).status, 'COMPLETED');
});

test('membership is isolated per group and the API validates wishlist links', async () => {
  const { group, owner, others, service, route, clock } = await fixture();
  const another = await service.create(others.at(-1).sub, { name: 'Different group', timeZone: 'UTC',
    joinAt: clock() + day, withdrawAt: clock() + day, giftAt: clock() + 2 * day });
  await reject(service.details(owner.sub, another.id), 404);
  assert.equal((await service.groups(owner.sub)).length, 1);
  const response = await route('PUT', '/groups/' + group.id + '/wishlist',
    JSON.stringify({ ideas: [{ label: 'Invalid URL', link: 'javascript:;' }] }), owner);
  assert.equal(response.statusCode, 400);
});
