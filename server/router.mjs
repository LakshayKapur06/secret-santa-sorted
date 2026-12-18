import { Problem, flag, requireThat } from './validation.mjs';

function reply(statusCode, value) {
  return { statusCode, headers: { 'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, body: JSON.stringify(value) };
}

export function createRouter(service) {
  return async function route(method, path, rawBody, identity) {
    try {
      if (method === 'OPTIONS') return { statusCode: 204, body: '' };
      if (method === 'GET' && path === '/health') return reply(200, { status: 'ok' });
      const invite = /^\/invites\/([A-Za-z0-9_-]{43})(\/join)?$/.exec(path);
      if (method === 'GET' && invite && !invite[2]) return reply(200, await service.preview(invite[1]));
      requireThat(identity?.sub && identity.username, 401, 'Sign in to continue.');
      let input = {};
      if (rawBody) {
        requireThat(Buffer.byteLength(rawBody) <= 95_000, 413, 'This request is too large.');
        try { input = JSON.parse(rawBody); } catch { throw new Problem(400, 'Invalid JSON.'); }
        requireThat(input && typeof input === 'object' && !Array.isArray(input), 400, 'Expected a JSON object.');
      }
      const { sub } = identity;
      if (invite && method === 'POST' && invite[2]) return reply(200, await service.join(sub, invite[1], input));
      if (path === '/profile' && method === 'GET') return reply(200, await service.profile(sub));
      if (path === '/profile' && method === 'PUT') return reply(200, await service.saveProfile(identity, input));
      if (path === '/groups' && method === 'GET') return reply(200, await service.groups(sub));
      if (path === '/groups' && method === 'POST') return reply(201, await service.create(sub, input));
      const groupsPage = /^\/groups\/page(?:\/([a-f0-9-]{36}))?$/.exec(path);
      if (groupsPage && method === 'GET') return reply(200, await service.groupsPage(sub, groupsPage[1]));
      if (path === '/notifications' && method === 'GET') return reply(200, await service.notifications(sub));
      if (path === '/notifications/status' && method === 'GET') return reply(200, await service.notificationStatus(sub));
      const notice = /^\/notifications\/([0-9#%a-f-]+)\/read$/.exec(path);
      if (notice && method === 'PUT') return reply(200, await service.read(sub, notice[1].replace(/%23/g, '#')));
      const group = /^\/groups\/([a-f0-9-]{36})(?:\/([a-z-]+)(?:\/([a-f0-9-]{36}))?)?$/.exec(path);
      if (group) {
        const [, id, action, target] = group;
        if (target && action !== 'requests') return reply(404, { error: 'Page not found.' });
        if (!action && method === 'GET') return reply(200, await service.details(sub, id));
        if (action === 'my-assignment' && method === 'GET') return reply(200, await service.reveal(sub, id));
        if (action === 'wishlist' && method === 'GET') return reply(200, await service.getWishlist(sub, id));
        if (action === 'wishlist' && method === 'PUT') return reply(200, await service.saveWishlist(sub, id, input));
        if (action === 'settings' && method === 'PUT') return reply(200, await service.configure(sub, id, input));
        if (action === 'exclusions' && method === 'PUT') return reply(200, await service.exclusions(sub, id, input));
        if (action === 'invite' && method === 'POST') return reply(200, await service.invitation(sub, id, flag(input.regenerate, true)));
        if (action === 'draw' && method === 'POST') return reply(200, await service.close(sub, id));
        if (action === 'withdraw' && method === 'POST') return reply(200, await service.withdraw(sub, id, input));
        if (action === 'requests' && method === 'PUT' && target) return reply(200, await service.decide(sub, id, target, input.decision));
        if (action === 'cancel' && method === 'POST') return reply(200, await service.cancel(sub, id));
      }
      return reply(404, { error: 'Page not found.' });
    } catch (error) {
      if (error instanceof Problem) return reply(error.status, { error: error.message });
      console.error('Application request failed', { error: error.name });
      return reply(500, { error: 'Something went wrong. Please try again.' });
    }
  };
}
