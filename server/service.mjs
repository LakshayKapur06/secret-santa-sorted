import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { draw, repair } from './matching.mjs';
import { dailySlot } from './limits.mjs';
import { put, del } from './store.mjs';
import { describe, emailCategories } from './notification-content.mjs';
import { flag, Problem, requireThat, settings, text, wishlist } from './validation.mjs';

const OPEN = 'REGISTRATION_OPEN', DRAWN = 'DRAWN', FAILED = 'DRAW_FAILED';
const COMPLETE = 'COMPLETED', CANCELLED = 'CANCELLED';
const DAY = 86_400_000;
const GROUP_PAGE_SIZE = 24;
const INBOX_SIZE = 100;
const emptyWishlist = { ideas: [], interests: '', favorites: '', preferences: '', avoid: '' };
const inviteKey = token => 'invite#' + createHash('sha256').update(token).digest('hex');
const member = (group, sub) => Object.hasOwn(group.members, sub);
const hasAccess = (group, sub) => group.owner === sub || member(group, sub);
const canReveal = group => group.status === DRAWN || group.status === COMPLETE;
const publicGroup = group => ({
  id: group.id, name: group.name, description: group.description, joinAt: group.joinAt,
  withdrawAt: group.withdrawAt, giftAt: group.giftAt, timeZone: group.timeZone,
  budget: group.budget, currency: group.currency, status: group.status,
  participantCount: Object.keys(group.members).length,
});
const ref = (sub, id) => ({ pk: 'user#' + sub, sk: 'group#' + id });
const note = (sub, type) => ({ sub, type });
const all = (group, type) => [...new Set([group.owner, ...Object.keys(group.members)])].map(sub => note(sub, type));
const open = (group, now) => group.status === OPEN && now < group.joinAt;
const withdrawalOpen = (group, now) => group.status === DRAWN && now < group.giftAt;

function privateGroup(group, sub, now) {
  const isOrganizer = group.owner === sub;
  return {
    ...publicGroup(group), location: group.location, isOrganizer, isParticipant: member(group, sub),
    accepting: open(group, now), canReveal: canReveal(group) && !!group.assignment[sub],
    canLeave: member(group, sub) && (open(group, now) || group.status === FAILED || withdrawalOpen(group, now)),
    canEditWishlist: member(group, sub) && ![CANCELLED, COMPLETE].includes(group.status),
    needsApproval: withdrawalOpen(group, now) && now >= group.withdrawAt,
    request: group.requests[sub]?.status ?? null,
    roster: Object.entries(group.members).map(([id, person], index) => ({ id: isOrganizer ? id : String(index), name: person.name })),
    ...(isOrganizer ? { invite: open(group, now) ? group.invite : null, failure: group.failure,
      revision: group.rev, exclusions: group.exclusions, requests: Object.entries(group.requests).map(([id, request]) => ({
        id, ...request, name: group.members[id]?.name ?? request.name,
      })) } : {}),
  };
}

function scheduled(group) {
  const { queue, due, ...plain } = group;
  if (group.status === OPEN) return { ...plain, queue: 'group', due: group.joinAt };
  if (group.status === DRAWN) return { ...plain, queue: 'group',
    due: group.reminded ? group.giftAt : group.giftAt - DAY };
  return plain;
}

export function createService(store, clock = Date.now) {
  const groupGet = id => store.get('group#' + id, 'state');
  const account = async sub => await store.get('user#' + sub, 'profile') ?? {
    pk: 'user#' + sub, sk: 'profile', rev: 0, name: '', prefs: { updates: false, withdrawals: false, reminders: false },
  };

  async function commit(group, expected, drafts, extra = []) {
    // Keep DynamoDB's 400 KB item limit well above the supported roster and wishlist sizes.
    requireThat(Buffer.byteLength(JSON.stringify(group), 'utf8') <= 350_000, 409, 'This exchange has reached its storage limit.');
    const writes = [put(scheduled(group), expected), ...extra];
    if (drafts.length) {
      const id = randomUUID();
      writes.push(put({ pk: 'event#' + id, sk: 'outbox', queue: 'event', due: clock(), id, rev: 1,
        groupId: group.id, groupName: group.name, createdAt: clock(), drafts }, null));
    }
    return store.write(writes);
  }

  async function change(id, action) {
    for (let attempt = 0; attempt < 8; attempt++) {
      const group = await groupGet(id);
      requireThat(group, 404, 'Exchange not found.');
      const result = await action(group, clock());
      if (!result) return group;
      const { drafts = [], extra = [] } = result;
      const expected = group.rev;
      group.rev++;
      if (await commit(group, expected, drafts, extra)) return group;
    }
    throw new Problem(409, 'The exchange changed while you were working. Please try again.');
  }

  function organizer(group, sub) {
    requireThat(group.owner === sub, 403, 'Only the organizer can do that.');
  }

  function authorized(group, sub) {
    requireThat(group && hasAccess(group, sub), 404, 'Exchange not found.');
  }

  function applyDraw(group, triggeredAt) {
    const assignment = draw(Object.keys(group.members), group.exclusions);
    if (!assignment) {
      const failure = Object.keys(group.members).length < 2
        ? 'At least two people need to participate.' : 'The current exclusions leave no valid matching.';
      if (group.status === FAILED && group.failure === failure) return null;
      group.status = FAILED;
      group.failure = failure;
      return { drafts: [note(group.owner, 'drawFailed'), ...all(group, 'closed')] };
    }
    group.status = DRAWN;
    group.assignment = assignment;
    group.assignmentVersion = 1;
    group.failure = null;
    const drafts = [...all(group, 'closed'), ...Object.keys(assignment).map(sub => note(sub, 'assignment'))];
    group.reminded = triggeredAt >= group.giftAt;
    return { drafts };
  }

  function applyWithdrawal(group, sub, now, request, reason = request?.reason ?? '') {
    const result = repair(Object.keys(group.members), group.exclusions, group.assignment, sub);
    if (!result) {
      if (request?.status === 'resolution') return null;
      group.requests[sub] = { ...request, name: group.members[sub].name, reason,
        submittedAt: request?.submittedAt ?? now, status: 'resolution', decidedAt: now };
      return { drafts: [note(group.owner, 'repairOrganizer'), note(sub, 'repairMember')] };
    }
    removeMember(group, sub);
    group.assignment = result.assignment;
    group.assignmentVersion++;
    group.changedCount = result.changed.length;
    const drafts = result.changed.map(id => note(id, 'reassigned'));
    if (request) {
      group.requests[sub] = { ...request, status: 'approved', decidedAt: now };
      drafts.push(note(sub, 'approved'));
    }
    return { drafts, extra: group.owner === sub ? [] : [del(ref(sub, group.id))] };
  }

  function removeMember(group, sub) {
    delete group.members[sub];
    group.exclusions = group.exclusions.filter(pair => !pair.includes(sub));
  }

  async function groupsPage(sub, after) {
    const rows = await store.query('user#' + sub, 'group#', GROUP_PAGE_SIZE + 1, after && 'group#' + after);
    const groups = await Promise.all(rows.slice(0, GROUP_PAGE_SIZE).map(row => groupGet(row.sk.slice(6))));
    const items = groups.filter(group => group && hasAccess(group, sub))
      .map(group => ({ ...publicGroup(group), isOrganizer: group.owner === sub }))
      .sort((a, b) => a.giftAt - b.giftAt);
    return { items, next: rows.length > GROUP_PAGE_SIZE ? rows[GROUP_PAGE_SIZE - 1].sk.slice(6) : null };
  }

  function getInbox(sub) {
    return store.query('user#' + sub, 'notice#', INBOX_SIZE);
  }

  return {
    async profile(sub) {
      const { name, prefs } = await account(sub);
      return { name, prefs };
    },

    async saveProfile(identity, input) {
      const { sub, username } = identity;
      for (let attempt = 0; attempt < 8; attempt++) {
        const current = await account(sub);
        const name = input.name === undefined ? current.name : text(input.name, 50, 'display name', true);
        requireThat(input.prefs === undefined || (input.prefs && typeof input.prefs === 'object' && !Array.isArray(input.prefs)),
          400, 'Invalid email preferences.');
        const prefs = Object.fromEntries(emailCategories.map(category => [
          category, flag(input.prefs?.[category], current.prefs[category]),
        ]));
        if (await store.write([put({ ...current, name, prefs, username, rev: current.rev + 1 }, current.rev || null)])) {
          return { name, prefs };
        }
      }
      throw new Problem(409, 'Settings changed. Please try again.');
    },

    groupsPage,
    async groups(sub) { return (await groupsPage(sub)).items; },

    async create(sub, input) {
      const now = clock();
      const profile = await account(sub);
      const participates = flag(input.participates, true);
      const name = input.displayName === undefined && profile.name ? profile.name : text(input.displayName, 50, 'display name', participates);
      const id = randomUUID();
      const invite = randomBytes(32).toString('base64url');
      const group = { pk: 'group#' + id, sk: 'state', id, rev: 1, ...settings(input, now), owner: sub, invite,
        status: OPEN, members: participates ? { [sub]: { name } } : {}, exclusions: [], requests: {},
        assignment: {}, assignmentVersion: 0, reminded: false, failure: null };
      for (let attempt = 0; attempt < 5; attempt++) {
        const slot = await dailySlot(store, 'user#' + sub, 'create', clock(), 12);
        requireThat(slot, 429, 'Daily exchange creation limit reached. Try again tomorrow (UTC).');
        if (await commit(group, null, [note(sub, 'registered')], [
          slot, put({ pk: inviteKey(invite), sk: 'lookup', groupId: id }, null), put(ref(sub, id)),
        ])) return privateGroup(group, sub, now);
      }
      throw new Problem(409, 'Please try creating the exchange again.');
    },

    async preview(token) {
      requireThat(/^[A-Za-z0-9_-]{43}$/.test(token), 404, 'This invitation is invalid or revoked.');
      const index = await store.get(inviteKey(token), 'lookup');
      const group = index && await groupGet(index.groupId);
      requireThat(group && group.invite === token, 404, 'This invitation is invalid or revoked.');
      requireThat(open(group, clock()), 410, 'Registration for this exchange has closed.');
      const { name, joinAt, giftAt, timeZone, budget, currency } = group;
      return { name, joinAt, giftAt, timeZone, budget, currency };
    },

    async join(sub, token, input) {
      requireThat(/^[A-Za-z0-9_-]{43}$/.test(token), 404, 'This invitation is invalid or revoked.');
      const index = await store.get(inviteKey(token), 'lookup');
      requireThat(index, 404, 'This invitation is invalid or revoked.');
      const profile = await account(sub);
      const group = await change(index.groupId, async (group, now) => {
        requireThat(group.invite === token, 404, 'This invitation is invalid or revoked.');
        if (member(group, sub)) return null;
        requireThat(open(group, now), 410, 'Registration for this exchange has closed.');
        requireThat(Object.keys(group.members).length < 100, 409, 'This exchange has reached 100 participants.');
        const name = input.displayName === undefined && profile.name
          ? profile.name : text(input.displayName, 50, 'display name', true);
        const slot = await dailySlot(store, 'user#' + sub, 'join', now, 30);
        requireThat(slot, 429, 'Daily exchange join limit reached. Try again tomorrow (UTC).');
        group.members[sub] = { name };
        return { drafts: [note(sub, 'registered')], extra: [slot, put(ref(sub, group.id))] };
      });
      return privateGroup(group, sub, clock());
    },

    async details(sub, id) {
      const group = await groupGet(id);
      authorized(group, sub);
      return privateGroup(group, sub, clock());
    },

    async configure(sub, id, input) {
      const group = await change(id, (group, now) => {
        organizer(group, sub);
        requireThat([OPEN, FAILED].includes(group.status), 409, 'Settings are locked after a successful draw.');
        requireThat(input.revision === undefined || input.revision === group.rev, 409, 'The exchange changed. Refresh before saving settings.');
        Object.assign(group, settings({ ...group, ...input }, now), { status: OPEN, failure: null });
        return {};
      });
      return privateGroup(group, sub, clock());
    },

    async invitation(sub, id, regenerate) {
      const group = await change(id, (group, now) => {
        organizer(group, sub);
        requireThat(open(group, now), 409, 'Invitations can change while registration is open.');
        const extra = group.invite ? [del({ pk: inviteKey(group.invite), sk: 'lookup' })] : [];
        group.invite = regenerate ? randomBytes(32).toString('base64url') : null;
        if (group.invite) extra.push(put({ pk: inviteKey(group.invite), sk: 'lookup', groupId: id }, null));
        return { extra };
      });
      return privateGroup(group, sub, clock());
    },

    async exclusions(sub, id, input) {
      const group = await change(id, group => {
        organizer(group, sub);
        requireThat([OPEN, FAILED].includes(group.status), 409, 'Exclusions are locked after a successful draw.');
        requireThat(input.revision === undefined || input.revision === group.rev, 409, 'The exchange changed. Refresh before saving restrictions.');
        requireThat(Array.isArray(input.pairs) && input.pairs.length <= 650, 400, 'Choose up to 650 restrictions.');
        const unique = new Set();
        const pairs = input.pairs.map(pair => {
          requireThat(Array.isArray(pair) && pair.length === 2 && pair.every(field => typeof field === 'string') &&
            pair[0] !== pair[1] && pair.every(id => member(group, id)), 400, 'Choose two different current participants.');
          const key = pair.join('/');
          requireThat(!unique.has(key), 400, 'This directional restriction already exists.');
          unique.add(key);
          return pair;
        });
        group.exclusions = pairs;
        return {};
      });
      return privateGroup(group, sub, clock());
    },

    async close(sub, id) {
      const group = await change(id, (group, now) => {
        organizer(group, sub);
        if (![OPEN, FAILED].includes(group.status)) return null;
        return applyDraw(group, now);
      });
      return privateGroup(group, sub, clock());
    },

    async tick(id) {
      return change(id, (group, now) => {
        // Re-read the revision and deadline; an indexed result may predate an extension.
        if (group.status === OPEN && now >= group.joinAt) return applyDraw(group, now);
        if (group.status !== DRAWN) return null;
        if (now >= group.giftAt) {
          group.status = COMPLETE;
          return {};
        }
        if (!group.reminded && now >= group.giftAt - DAY) {
          group.reminded = true;
          return { drafts: all(group, 'reminder') };
        }
        return null;
      });
    },

    async reveal(sub, id) {
      const group = await groupGet(id);
      authorized(group, sub);
      const recipient = canReveal(group) && group.assignment[sub];
      requireThat(recipient, 409, 'You do not have a recipient to reveal right now.');
      return { group: publicGroup(group), recipient: { name: group.members[recipient].name,
        wishlist: group.members[recipient].wishlist ?? emptyWishlist }, version: group.assignmentVersion };
    },

    async getWishlist(sub, id) {
      const group = await groupGet(id);
      authorized(group, sub);
      requireThat(member(group, sub), 403, 'Join the exchange to make a wishlist.');
      return group.members[sub].wishlist ?? emptyWishlist;
    },

    async saveWishlist(sub, id, input) {
      const entry = wishlist(input);
      requireThat(Buffer.byteLength(JSON.stringify(entry), 'utf8') <= 2100, 400, 'Shorten the wishlist to save it.');
      const group = await change(id, group => {
        authorized(group, sub);
        requireThat(member(group, sub) && ![COMPLETE, CANCELLED].includes(group.status), 409, 'This wishlist cannot be edited.');
        group.members[sub].wishlist = entry;
        return {};
      });
      return group.members[sub].wishlist;
    },

    async withdraw(sub, id, input) {
      const reason = text(input.reason, 180, 'withdrawal reason');
      const group = await change(id, (group, now) => {
        authorized(group, sub);
        if (!member(group, sub) && group.owner === sub) return null;
        if ([OPEN, FAILED].includes(group.status)) {
          requireThat(group.status === FAILED || now < group.joinAt, 409, 'The scheduled draw is pending. Please try again shortly.');
          removeMember(group, sub);
          return { extra: group.owner === sub ? [] : [del(ref(sub, group.id))] };
        }
        requireThat(withdrawalOpen(group, now), 409, 'Withdrawal is closed for this exchange.');
        const previous = group.requests[sub];
        if (previous?.status === 'pending' || previous?.status === 'resolution') return null;
        requireThat(previous?.status !== 'rejected', 409, 'Your organizer has already declined this request.');
        if (now < group.withdrawAt) return applyWithdrawal(group, sub, now, undefined, reason);
        group.requests[sub] = { status: 'pending', reason, name: group.members[sub].name, submittedAt: now };
        const drafts = sub === group.owner ? [note(sub, 'request')] : [note(group.owner, 'request'), note(sub, 'requestReceipt')];
        return { drafts };
      });
      return hasAccess(group, sub) ? privateGroup(group, sub, clock()) : { left: true };
    },

    async decide(sub, id, target, decision) {
      requireThat(['approve', 'reject'].includes(decision), 400, 'Choose an approval decision.');
      const group = await change(id, (group, now) => {
        organizer(group, sub);
        requireThat(withdrawalOpen(group, now), 409, 'Withdrawal is closed for this exchange.');
        const request = group.requests[target];
        requireThat(request, 404, 'Withdrawal request not found.');
        if (!['pending', 'resolution'].includes(request.status)) return null;
        if (decision === 'approve') return applyWithdrawal(group, target, now, request);
        group.requests[target] = { ...request, status: 'rejected', decidedAt: now };
        return { drafts: [note(target, 'rejected')] };
      });
      return privateGroup(group, sub, clock());
    },

    async cancel(sub, id) {
      const group = await change(id, group => {
        organizer(group, sub);
        if ([CANCELLED, COMPLETE].includes(group.status)) return null;
        group.status = CANCELLED;
        group.assignment = {};
        return { drafts: all(group, 'cancelled') };
      });
      return privateGroup(group, sub, clock());
    },

    async notificationStatus(sub) {
      return { unread: (await getInbox(sub)).filter(item => !item.read).length };
    },

    async notifications(sub) {
      const items = await getInbox(sub);
      return { unread: items.filter(item => !item.read).length,
        items: items.map(({ sk, createdAt, type, groupId, groupName, read }) => ({
          id: sk.slice(7), createdAt, type, groupName, groupId, read, ...describe(type, groupId),
        })) };
    },

    async read(sub, id) {
      requireThat(/^\d{13}#[a-f0-9-]{36}-\d{1,3}$/.test(id), 404, 'Notification not found.');
      const item = await store.get('user#' + sub, 'notice#' + id);
      requireThat(item, 404, 'Notification not found.');
      if (!item.read) await store.write([put({ ...item, read: true, rev: item.rev + 1 }, item.rev)]);
      return { read: true };
    },
  };
}
