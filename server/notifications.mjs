import { createHash } from 'node:crypto';
import { dailySlot } from './limits.mjs';
import { put, del } from './store.mjs';
import { describe, renderEmail } from './notification-content.mjs';

const MAX_ATTEMPTS = 5;
const DELIVERY_CHECKS = 36;
const statusName = status => ({ Delivery: 'delivered', Bounce: 'bounced', Complaint: 'complained',
  Reject: 'failed', 'Rendering Failure': 'failed', DeliveryDelay: 'delayed',
})[status];
const terminal = new Set(['delivered', 'bounced', 'complained', 'failed']);
const jobKey = id => 'mail#' + id;
const generic = (where, error) => console.warn(where, { error: error.name });

export function createNotifications({ store, provider, resolveEmail, origin, clock = Date.now, dailyEmailLimit = 200 }) {
  async function project(event) {
    const now = clock();
    if (event.due > now) return;
    // The stream and scheduler can see the same event. Lease the work before
    // fanning out, and leave enough time for a timed-out worker to stop.
    const lease = { ...event, due: now + 180_000, rev: event.rev + 1 };
    if (!await store.write([put(lease, event.rev)])) return;
    // Each recipient's inbox entry and email job share a deterministic identity.
    for (let index = 0; index < event.drafts.length; index++) {
      const { sub, type } = event.drafts[index];
      const id = event.id + '-' + index;
      const expires = Math.floor(event.createdAt / 1000) + 180 * 86_400;
      const notice = { pk: 'user#' + sub, sk: 'notice#' + event.createdAt + '#' + id,
        type, groupId: event.groupId, groupName: event.groupName, createdAt: event.createdAt, rev: 1, read: false, expires };
      const { category } = describe(type, event.groupId);
      const ops = [put(notice, null)];
      const profile = provider && category ? await store.get('user#' + sub, 'profile') : undefined;
      if (profile?.username && profile.prefs?.[category]) {
        ops.push(put({ pk: jobKey(id), sk: 'delivery', id, sub, type, groupId: event.groupId,
          groupName: event.groupName, status: 'queued', rev: 1, attempts: 0,
          queue: 'mail', createdAt: event.createdAt, due: event.createdAt, provider: provider.name, expires }, null));
      }
      await store.write(ops);
    }
    await store.write([del(lease, lease.rev)]);
  }

  async function change(job, patch, due, extra = []) {
    const { queue, due: previousDue, ...base } = job;
    const next = { ...base, ...patch, rev: job.rev + 1 };
    if (due !== undefined) Object.assign(next, { queue: 'mail', due });
    return await store.write([put(next, job.rev), ...extra]) ? next : null;
  }

  async function claimEmail(job, addressKey, now) {
    for (let attempt = 0; attempt < 6; attempt++) {
      const slot = await dailySlot(store, 'limit#mail', 'send', now, dailyEmailLimit);
      if (!slot) {
        await change(job, { status: 'skipped', failure: 'daily_limit' });
        return null;
      }
      const claim = await change(job, { status: 'sending', attempts: job.attempts + 1, addressKey }, now + 120_000, [slot]);
      if (claim || (await store.get(job.pk, job.sk))?.rev !== job.rev) return claim;
    }
    // The scheduler will pick up an unchanged job again if the counter was busy.
    return null;
  }

  async function retry(job, errorKind, now, providerCode) {
    if (job.attempts >= MAX_ATTEMPTS) return change(job, { status: 'failed', failure: errorKind, providerCode });
    const delay = 60_000 * 2 ** Math.max(0, job.attempts - 1);
    return change(job, { status: 'retry', failure: errorKind, providerCode }, now + delay);
  }

  async function outcome(job, status, { messageId = job.messageId, suppressBounce = true } = {}) {
    // A complaint (or bounce) can arrive after a delivery notice. Never regress it.
    const suppress = job.addressKey && (status === 'complained' || (status === 'bounced' && suppressBounce));
    if ((job.status === status && (!suppress || job.suppressed)) || job.status === 'complained' ||
        (job.status === 'bounced' && !['bounced', 'complained'].includes(status)) ||
        (terminal.has(job.status) && !['bounced', 'complained'].includes(status))) return true;
    const eventAt = clock();
    return !!await change(job, { status, messageId, eventAt, ...(suppress && { suppressed: true }) },
      status === 'delayed' ? eventAt + 43_200_000 : undefined,
      suppress ? [put({ pk: job.addressKey, sk: 'suppression', status })] : []);
  }

  async function send(candidate) {
    const job = await store.get(candidate.pk, candidate.sk);
    const now = clock();
    if (!job || job.due === undefined || job.due > now || !provider) return;
    if (job.provider !== provider.name) return change(job, { status: 'skipped', failure: 'provider_changed' });
    if (job.status === 'sending') {
      // An expired lease has an ambiguous outcome. SES has no client idempotency key.
      return change(job, { status: 'unconfirmed', failure: 'expired_send_lease' });
    }
    if (job.status === 'accepted' || job.status === 'delayed') {
      if (!provider.lookup || !job.messageId) return change(job, { status: 'unconfirmed', failure: 'no_delivery_receipt' });
      const pollCount = (job.pollCount ?? 0) + 1;
      let status;
      try { status = await provider.lookup(job.messageId); } catch { /* Poll again within the delivery window. */ }
      if (terminal.has(status)) return outcome(job, status);
      if (pollCount >= DELIVERY_CHECKS) return change(job, { status: 'unconfirmed', pollCount });
      return change(job, { status: status === 'delayed' ? 'delayed' : job.status, pollCount }, now + 600_000);
    }
    if (now - job.createdAt > 86_400_000) return change(job, { status: 'skipped', failure: 'stale' });
    const content = describe(job.type, job.groupId);
    const profile = await store.get('user#' + job.sub, 'profile');
    if (!profile?.prefs?.[content.category] || !profile.username) return change(job, { status: 'skipped', failure: 'preference' });

    let address;
    try { address = await resolveEmail(job.sub, profile.username); }
    catch {
      const claim = await change(job, { attempts: job.attempts + 1 }, now + 60_000);
      return claim && retry(claim, 'identity_lookup', now);
    }
    if (!address) return change(job, { status: 'skipped', failure: 'unverified_address' });
    const addressKey = 'address#' + createHash('sha256').update(address.trim().toLowerCase()).digest('hex');
    if (await store.get(addressKey, 'suppression')) return change(job, { status: 'skipped', failure: 'suppressed' });
    const claim = await claimEmail(job, addressKey, now);
    if (!claim) return;
    try {
      const messageId = await provider.send({ id: job.id, to: address, ...renderEmail({ ...job, ...content }, origin) });
      await change(claim, { status: 'accepted', messageId, acceptedAt: clock(), failure: null, providerCode: null },
        provider.lookup ? now + 300_000 : now + 43_200_000);
    } catch (error) {
      if (error.kind === 'retry') return retry(claim, 'provider_throttle', now, error.providerCode);
      const status = error.kind === 'permanent' ? 'failed' : 'unconfirmed';
      await change(claim, { status, failure: error.kind ?? 'ambiguous_provider_result', providerCode: error.providerCode });
    }
  }

  async function process(work, fn, label, parallel) {
    for (let i = 0; i < work.length; i += parallel) {
      await Promise.all(work.slice(i, i + parallel).map(async item => {
        try { await fn(item); } catch (error) { generic(label, error); }
      }));
    }
  }

  return {
    async publishEvent(pk, sk) {
      const event = await store.get(pk, sk);
      if (event?.queue === 'event') await project(event);
    },
    async publishPending() {
      await process(await store.due('event', clock(), 40), project, 'event projection deferred', 4);
    },
    async sendPending() {
      if (provider) await process(await store.due('mail', clock(), 40), send, 'email job deferred', 4);
    },
    async sesEvent(event) {
      const id = event.mail?.tags?.job?.[0];
      const messageId = event.mail?.messageId;
      const status = statusName(event.eventType);
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}-\d{1,3}$/.test(id) || !status || typeof messageId !== 'string' || !messageId) return;
      for (let attempt = 0; attempt < 6; attempt++) {
        const job = await store.get(jobKey(id), 'delivery');
        if (!job?.addressKey || job.provider !== 'ses' || (job.messageId && messageId !== job.messageId)) return;
        if (await outcome(job, status, { messageId, suppressBounce: event.bounce?.bounceType === 'Permanent' })) return;
      }
      throw new Error('Delivery status write contention');
    },
  };
}
