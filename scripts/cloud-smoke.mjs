import { randomBytes } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { CognitoIdentityProviderClient, AdminCreateUserCommand, AdminSetUserPasswordCommand,
  AdminDeleteUserCommand } from '@aws-sdk/client-cognito-identity-provider';
import { GetEmailIdentityCommand, SESv2Client } from '@aws-sdk/client-sesv2';
import { chromium } from 'playwright';
import { DynamoStore } from '../server/dynamo.mjs';

const deployment = JSON.parse(await readFile('.local/aws-deployment.json', 'utf8'));
const { region, app, data } = deployment;
process.env.AWS_REGION = region;
const cognito = new CognitoIdentityProviderClient({ region });
const pool = { UserPoolId: data.Pool };
const origin = app.Origin;
const inbox = process.env.SANTA_LIVE_TEST_INBOX;
const smokeMode = inbox ? 'mail' : 'workflow';
const identifier = randomBytes(4).toString('hex');
const created = [];
const contexts = [];
const checks = [];
let step = 'create test identities';

const completed = text => { checks.push(text); console.log('PASS ' + text); };

async function testIdentity(name, address = name.toLowerCase() + '-' + identifier + '@example.invalid', verified = false) {
  const secret = randomBytes(18).toString('base64url') + 'aA7!';
  const response = await cognito.send(new AdminCreateUserCommand({ ...pool, Username: address, MessageAction: 'SUPPRESS',
    UserAttributes: [{ Name: 'email', Value: address }, ...(verified ? [{ Name: 'email_verified', Value: 'true' }] : [])],
  }));
  const username = response.User.Username;
  created.push(username);
  await cognito.send(new AdminSetUserPasswordCommand({ ...pool, Username: username, Password: secret, Permanent: true }));
  return { name, address, secret, sub: response.User.Attributes?.find(attribute => attribute.Name === 'sub')?.Value ?? username };
}

async function login(browser, person, next = '/groups') {
  step = 'Cognito sign-in to ' + next;
  const context = await browser.newContext({ baseURL: origin, viewport: { width: 1360, height: 900 } });
  contexts.push(context);
  const page = await context.newPage();
  await page.goto('/signin?next=' + encodeURIComponent(next));
  await page.getByRole('button', { name: 'Continue to sign in' }).click();
  const username = page.locator('input[name="username"]:visible').first();
  const password = page.locator('input[name="password"]:visible').first();
  await username.fill(person.address);
  await password.fill(person.secret);
  await password.press('Enter');
  await page.waitForURL(url => url.origin === origin && url.pathname === next, { timeout: 35_000 });
  return page;
}

async function create(page, name, testSoon = false) {
  step = 'create an exchange';
  await page.goto('/groups/new');
  await page.getByLabel('Group name').fill(name);
  await page.getByLabel('Your display name').fill('Avery');
  if (testSoon) {
    const now = Date.now();
    const asField = seconds => new Date(now + seconds * 1_000).toISOString().slice(0, 16);
    await page.getByLabel('Event time zone').fill('UTC');
    await page.getByLabel('Joining deadline').fill(asField(125));
    await page.getByLabel('Withdrawal deadline').fill(asField(245));
    await page.getByLabel('Gifting date').fill(asField(365));
  }
  await page.getByRole('button', { name: 'Create exchange' }).click();
  await page.getByRole('heading', { name, exact: true }).waitFor();
  return { path: new URL(page.url()).pathname, invite: await page.getByRole('textbox', { name: 'Invitation link' }).inputValue() };
}

async function join(page, person, invite, name) {
  step = 'join from an invitation';
  await page.goto(invite);
  await page.getByLabel('Your display name').fill(person.name);
  await page.getByRole('button', { name: 'Join exchange' }).click();
  await page.waitForURL(url => url.origin === origin && /^\/groups\/[a-f\d-]{36}$/.test(url.pathname));
  await page.getByRole('heading', { name, exact: true }).waitFor();
}

async function reveal(page, path) {
  step = 'reveal a private assignment';
  await page.goto(path + '/reveal');
  await page.getByRole('button', { name: 'Unwrap my gift' }).click();
  await page.locator('.recipient-result > h2').waitFor();
  return page.locator('.recipient-result > h2').innerText();
}

async function testWorkflow(browser) {
  const people = await Promise.all(['Avery', 'Rowan', 'Noel', 'Ivy'].map(name => testIdentity(name)));
  const pages = await Promise.all(people.map(person => login(browser, person)));
  completed('Cognito hosted OAuth sign-in returned four isolated browser sessions');
  const [host, ...guests] = pages;
  const name = 'AWS workflow smoke ' + identifier;
  const { path, invite } = await create(host, name);
  await Promise.all(guests.map((guest, index) => join(guest, people[index + 1], invite, name)));
  await host.reload();
  await host.getByText('4 participants').waitFor();
  await host.getByLabel('Gift giver').selectOption({ label: 'Avery' });
  await host.getByLabel('Cannot gift to').selectOption({ label: 'Rowan' });
  await host.getByRole('button', { name: 'Add restriction' }).click();
  await host.getByRole('button', { name: 'Remove restriction for Avery' }).waitFor();
  completed('DynamoDB-backed group creation, invitation joining, and directional exclusions');
  await Promise.all(guests.map(async (guest, index) => {
    await guest.getByRole('link', { name: 'Edit my wishlist' }).click();
    await guest.getByRole('button', { name: 'Add gift idea' }).click();
    await guest.getByLabel('Gift idea 1').fill('AWS demo gift for ' + people[index + 1].name);
    await guest.getByRole('button', { name: 'Save wishlist' }).click();
    await guest.getByText('Wishlist saved.').waitFor();
  }));
  host.once('dialog', dialog => dialog.accept());
  await host.getByRole('button', { name: 'Close registration and draw' }).click();
  await host.getByText('Assignments ready', { exact: true }).waitFor();
  const before = await reveal(host, path);
  if (before === 'Avery' || before === 'Rowan') throw new Error('Draw did not respect the directional rule.');
  await host.getByText('AWS demo gift for ' + before).waitFor();
  const result = await host.evaluate(async ({ api, path }) => {
    const key = Object.keys(sessionStorage).find(name => name.startsWith('oidc.user:'));
    const token = key && JSON.parse(sessionStorage.getItem(key)).access_token;
    const headers = { Authorization: 'Bearer ' + token };
    const group = await fetch(api + path, { headers });
    const body = await group.json();
    return { status: group.status, exposesAssignments: Object.hasOwn(body, 'assignment') };
  }, { api: data.Api, path });
  if (result.status !== 200 || result.exposesAssignments) throw new Error('Organizer response did not preserve assignment privacy.');
  completed('Early draw, own-recipient reveal, private wishlist, and organizer response privacy');
  const leaving = pages[people.findIndex(person => person.name === before)];
  await leaving.goto(path);
  await leaving.getByRole('button', { name: 'Withdraw from exchange' }).click();
  await leaving.getByRole('button', { name: 'Confirm withdrawal' }).click();
  await leaving.getByRole('heading', { name: 'My exchanges' }).waitFor();
  const after = await reveal(host, path);
  if (after === before) throw new Error('Recipient did not change after withdrawal.');
  await host.getByText('AWS demo gift for ' + after).waitFor();
  await host.goto('/notifications');
  const changed = host.locator('article').filter({ hasText: 'Your Secret Santa recipient changed' });
  await changed.waitFor({ timeout: 85_000 });
  await changed.getByRole('button', { name: 'Mark as read' }).click();
  await changed.getByRole('button', { name: 'Mark as read' }).waitFor({ state: 'hidden' });
  completed('Withdrawal repair, updated wishlist, stream-projected private notifications, and read state');

  const scheduledName = 'AWS scheduled draw smoke ' + identifier;
  const scheduled = await create(host, scheduledName, true);
  await join(guests[0], people[1], scheduled.invite, scheduledName);
  await host.getByText('Assignments ready', { exact: true }).waitFor({ timeout: 210_000 });
  await reveal(host, scheduled.path);
  completed('EventBridge invoked the automatic draw after the joining deadline');
}

async function testMail(browser) {
  if (deployment.emailMode !== 'ses') throw new Error('Live email smoke requires the SES-enabled deployment.');
  const identity = await new SESv2Client({ region }).send(new GetEmailIdentityCommand({ EmailIdentity: inbox }));
  if (!identity.VerifiedForSendingStatus) throw new Error('The consenting test address must be verified in regional SES.');
  const owner = await testIdentity('Avery', inbox, true);
  const guest = await testIdentity('Rowan');
  const host = await login(browser, owner, '/settings');
  step = 'opt in to transactional notifications';
  await host.getByRole('checkbox', { name: /Exchange and assignment updates/ }).check();
  await host.getByRole('button', { name: 'Save preferences' }).click();
  await host.getByText('Preferences saved').waitFor();
  const name = 'Private email smoke ' + identifier;
  const { path, invite } = await create(host, name);
  const guestPage = await login(browser, guest);
  await join(guestPage, guest, invite, name);
  await host.reload();
  await host.getByText('2 participants').waitFor();
  host.once('dialog', dialog => dialog.accept());
  await host.getByRole('button', { name: 'Close registration and draw' }).click();
  await host.getByText('Assignments ready', { exact: true }).waitFor();
  const store = new DynamoStore(data.Table);
  const results = new Map();
  step = 'check SES provider events';
  for (let attempt = 0; attempt < 36; attempt++) {
    for (const notice of await store.query('user#' + owner.sub, 'notice#')) {
      if (notice.groupId !== path.split('/').at(-1) || !['registered', 'assignment'].includes(notice.type)) continue;
      const delivery = await store.get('mail#' + notice.sk.split('#').at(-1), 'delivery');
      if (delivery && results.get(notice.type) !== delivery.status) {
        console.log('SES ' + notice.type + ' ' + delivery.status + (delivery.providerCode ? ' (' + delivery.providerCode + ')' : ''));
        results.set(notice.type, delivery.status);
      }
    }
    if (results.get('registered') === 'delivered' && results.get('assignment') === 'delivered') {
      completed('SES reported confirmed delivery for registration and assignment-ready emails to the consenting verified inbox');
      return;
    }
    if ([...results.values()].some(status => ['failed', 'bounced', 'complained', 'skipped'].includes(status))) {
      throw new Error('A delivery job stopped before confirmation.');
    }
    await sleep(5000);
  }
  throw new Error('Timed out awaiting confirmed SES delivery.');
}

let browser;
let failure;
try {
  browser = await chromium.launch();
  if (inbox) await testMail(browser);
  else await testWorkflow(browser);
} catch (error) {
  failure = error;
  if (error.name === 'UsernameExistsException') console.error('The test inbox already belongs to a Cognito account. Existing account was preserved.');
  else {
    console.error('Live smoke stopped during ' + step + ': ' + error.message.split('\n')[0]);
    for (const context of contexts) {
      for (const page of context.pages()) {
        const url = new URL(page.url());
        if (url.origin !== origin) continue;
        const alert = (await page.getByRole('alert').allTextContents())[0];
        if (alert) console.error('Application notice: ' + alert);
      }
    }
  }
} finally {
  for (const context of contexts) await context.close();
  if (browser) await browser.close();
  for (const Username of created) {
    try { await cognito.send(new AdminDeleteUserCommand({ ...pool, Username })); }
    catch (error) { console.warn('Isolated test account cleanup did not finish: ' + error.name); }
  }
  await writeFile('.local/live-' + smokeMode + '-report.json',
    JSON.stringify({ mode: smokeMode, checks, success: !failure, checkedAt: new Date().toISOString() }, null, 2));
  if (failure) process.exitCode = 1;
}
