import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as viteServer } from 'vite';
import { MemoryStore } from '../server/store.mjs';
import { createService } from '../server/service.mjs';
import { createRouter } from '../server/router.mjs';
import { createNotifications } from '../server/notifications.mjs';

const port = Number(process.env.SANTA_LOCAL_PORT ?? 5173);
const host = '127.0.0.1';
const origin = 'http://' + host + ':' + port;
const store = new MemoryStore();
const service = createService(store);
const route = createRouter(service);
const notifications = createNotifications({ store, origin });
const accounts = ['Avery', 'Rowan', 'Noel', 'Ivy', 'Holly', 'Jules'].map(name => ({
  name, sub: randomUUID(), token: randomUUID(), username: 'local-' + name.toLowerCase(),
}));
for (const account of accounts) await service.saveProfile(account, { name: account.name });

const tick = setInterval(async () => {
  try {
    for (const group of await store.due('group', Date.now(), 30)) await service.tick(group.id);
    await notifications.publishPending();
  } catch (error) { console.warn('Local scheduler deferred', { error: error.name }); }
}, 750);
tick.unref();

const vite = await viteServer({ server: { middlewareMode: true, hmr: false, allowedHosts: [host],
  watch: { ignored: ['**/outputs/**', '**/test-results/**'] } } });
createServer(async (request, response) => {
  const path = new URL(request.url, origin).pathname;
  if (path === '/app-config.json') {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify({ api: '/api', local: true }));
    return;
  }
  if (!path.startsWith('/api/')) {
    vite.middlewares(request, response);
    return;
  }
  if (path === '/api/local/accounts' && request.method === 'GET') {
    response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    response.end(JSON.stringify(accounts.map(({ name, token }) => ({ name, token }))));
    return;
  }
  const token = request.headers.authorization?.replace(/^Bearer /, '');
  const account = accounts.find(person => person.token === token);
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 95_000) {
      response.writeHead(413);
      response.end();
      return;
    }
    chunks.push(chunk);
  }
  const result = await route(request.method, path.slice(4), Buffer.concat(chunks).toString('utf8'), account);
  // Local test mode projects durable events before the next screen is rendered.
  await notifications.publishPending();
  response.writeHead(result.statusCode, result.headers);
  response.end(result.body);
}).listen(port, host, () => console.log('Local exchange and fixture accounts: ' + origin));
