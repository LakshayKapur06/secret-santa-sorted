import { test, expect } from '@playwright/test';

const signIn = async (page, name, next = '/groups') => {
  await page.goto('/signin?next=' + encodeURIComponent(next));
  await page.getByRole('button', { name, exact: true }).click();
};

test('desktop: copy an invite, join as participants, configure a directional rule, unwrap and repair', async ({ browser }, testInfo) => {
  const host = await browser.newContext({ viewport: { width: 1360, height: 900 },
    permissions: ['clipboard-read', 'clipboard-write'], baseURL: 'http://127.0.0.1:5173' });
  const page = await host.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Secret Santa, sorted.' })).toBeVisible();
  await expect(page.locator('.winter-night .snowflake')).toHaveCount(34);
  const scene = page.locator('canvas.winter-scene');
  await expect(scene).toBeVisible();
  await expect(scene).toHaveCSS('image-rendering', 'pixelated');
  await expect.poll(() => scene.evaluate(canvas =>
    Array.from(canvas.getContext('2d').getImageData(222, 35, 1, 1).data)
  )).toEqual([224, 246, 255, 255]);
  await page.screenshot({ path: testInfo.outputPath('desktop-home.png'), fullPage: true });
  await page.getByRole('link', { name: 'Create an exchange' }).click();
  await page.getByRole('button', { name: 'Avery', exact: true }).click();
  await page.getByLabel('Group name').fill('The Christmas Gang');
  await page.getByLabel('Gift budget').fill('30');
  const currency = page.getByLabel('Currency');
  await expect(currency.locator('option[value="EUR"]')).toHaveText(/Euro/);
  await expect(currency.locator('option[value="GBP"]')).toHaveText(/Pound/);
  await currency.selectOption('INR');
  await page.getByRole('button', { name: 'Create exchange' }).click();
  await expect(page.getByRole('heading', { name: 'The Christmas Gang', exact: true })).toBeVisible();
  await expect(page.getByText(/₹30/)).toBeVisible();
  const exchangePath = new URL(page.url()).pathname;
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Invitation copied.')).toBeVisible();
  const invitation = await page.evaluate(() => navigator.clipboard.readText());
  expect(invitation).toMatch(/\/join\/[A-Za-z0-9_-]{43}$/);
  const guests = [];
  for (const name of ['Rowan', 'Noel', 'Ivy']) {
    const context = await browser.newContext({ viewport: { width: 1280, height: 850 }, baseURL: 'http://127.0.0.1:5173' });
    const guest = await context.newPage();
    let releaseProfile;
    let profileDelivered;
    if (name === 'Rowan') {
      const gate = new Promise(resolve => { releaseProfile = resolve; });
      await guest.route('**/api/profile', async route => {
        const response = await route.fetch();
        await gate;
        await route.fulfill({ response, json: { ...await response.json(), name: '' } });
      });
      profileDelivered = guest.waitForResponse(response => new URL(response.url()).pathname === '/api/profile');
    }
    await guest.goto(invitation);
    await expect(guest.getByRole('heading', { name: 'The Christmas Gang', exact: true })).toBeVisible();
    await expect(guest.getByRole('heading', { name: 'Participants' })).toHaveCount(0);
    await guest.getByRole('link', { name: 'Sign in to join' }).click();
    await guest.getByRole('button', { name, exact: true }).click();
    if (releaseProfile) {
      await guest.getByLabel('Your display name').fill(name);
      releaseProfile();
      await profileDelivered;
      await expect(guest.getByLabel('Your display name')).toHaveValue(name);
    }
    await guest.getByRole('button', { name: 'Join exchange' }).click();
    await guest.waitForURL(url => url.pathname === exchangePath);
    await expect(guest.getByRole('heading', { name: 'The Christmas Gang', exact: true })).toBeVisible();
    await expect(guest.getByRole('heading', { name: 'Organizer controls' })).toHaveCount(0);
    await guest.getByRole('link', { name: 'Edit my wishlist' }).click();
    await guest.getByRole('button', { name: 'Add gift idea' }).click();
    await guest.getByLabel('Gift idea 1').fill(name + '’s favorite tea');
    await guest.getByRole('button', { name: 'Save wishlist' }).click();
    await expect(guest.getByText('Wishlist saved.')).toBeVisible();
    guests.push({ context, page: guest, name });
  }
  await page.reload();
  await expect(page.getByText('4 participants')).toBeVisible();
  await page.getByLabel('Gift giver').selectOption({ label: 'Avery' });
  await page.getByLabel('Cannot gift to').selectOption({ label: 'Rowan' });
  await page.getByRole('button', { name: 'Add restriction' }).click();
  await expect(page.getByRole('button', { name: 'Remove restriction for Avery' })).toBeVisible();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Close registration and draw' }).click();
  await expect(page.getByText('Assignments ready', { exact: true })).toBeVisible();
  await page.getByRole('link', { name: 'Reveal my recipient' }).click();
  await page.getByRole('button', { name: 'Unwrap my gift' }).click();
  await expect(page.getByRole('heading', { name: 'Their wishlist' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Rowan', exact: true })).toHaveCount(0);
  const organizerRecipient = await page.locator('.recipient-result > h2').innerText();
  expect(['Noel', 'Ivy']).toContain(organizerRecipient);
  await expect(page.getByText(organizerRecipient + '’s favorite tea')).toBeVisible();

  const leaving = guests.find(person => person.name === organizerRecipient);
  await leaving.page.goto(exchangePath);
  await leaving.page.getByRole('button', { name: 'Withdraw from exchange' }).click();
  await leaving.page.getByRole('button', { name: 'Confirm withdrawal' }).click();
  await expect(leaving.page.getByRole('heading', { name: 'My exchanges' })).toBeVisible();

  await page.reload();
  await page.getByRole('button', { name: 'Unwrap my gift' }).click();
  await expect(page.getByRole('heading', { name: 'Their wishlist' })).toBeVisible();
  await expect(page.getByRole('heading', { name: organizerRecipient, exact: true })).toHaveCount(0);
  await expect(page.getByText(organizerRecipient + '’s favorite tea')).toHaveCount(0);

  await page.getByRole('link', { name: /^Notifications/ }).click();
  const change = page.locator('article').filter({ hasText: 'Your Secret Santa recipient changed' });
  await expect(change).toBeVisible();
  await change.getByRole('button', { name: 'Mark as read' }).click();
  await expect(change.getByRole('button', { name: 'Mark as read' })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath('desktop-inbox.png'), fullPage: true });

  for (const guest of guests) await guest.context.close();
  await host.close();
});

test('honors currency precision, protects organizer edits, and offers snowfall and privacy controls', async ({ page, context }) => {
  await page.goto('/');
  const snowfall = page.getByRole('checkbox', { name: 'Show snowfall' });
  await snowfall.uncheck();
  await expect(page.locator('.snowflake')).toHaveCount(0);
  await page.getByRole('link', { name: 'Privacy and data' }).click();
  await expect(page.getByRole('heading', { name: 'Privacy and data' })).toBeVisible();
  await expect(snowfall).not.toBeChecked();
  await snowfall.check();
  await expect(page.locator('.winter-night .snowflake')).toHaveCount(34);

  await signIn(page, 'Jules', '/groups/new');
  await page.getByLabel('Group name').fill('Precision exchange');
  await page.getByLabel('Gift budget').fill('12.345');
  await page.getByLabel('Currency').selectOption('KWD');
  await page.getByRole('button', { name: 'Create exchange' }).click();
  await expect(page.getByRole('heading', { name: 'Precision exchange' })).toBeVisible();
  const amount = await page.evaluate(() => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'KWD' }).format(12.345));
  await expect(page.getByText(amount, { exact: true })).toBeVisible();
  const path = new URL(page.url()).pathname;
  const invite = page.getByRole('textbox', { name: 'Invitation link' });
  const oldInvite = await invite.inputValue();
  await page.getByRole('button', { name: 'Edit exchange settings' }).click();
  await page.getByLabel('Description').fill('First draft');

  const other = await context.newPage();
  await signIn(other, 'Jules', path);
  other.once('dialog', dialog => dialog.accept());
  await other.getByRole('button', { name: 'Replace link' }).click();
  await expect(other.getByRole('textbox', { name: 'Invitation link' })).not.toHaveValue(oldInvite);
  const newInvite = await other.getByRole('textbox', { name: 'Invitation link' }).inputValue();
  await other.close();
  await page.bringToFront();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(invite).toHaveValue(newInvite);
  await page.getByRole('button', { name: 'Save exchange settings' }).click();
  await expect(page.getByRole('alert')).toHaveText('The exchange changed. Refresh before saving settings.');
  await page.getByRole('button', { name: 'Refresh exchange' }).click();
  await page.getByRole('button', { name: 'Edit exchange settings' }).click();
  await page.getByLabel('Description').fill('Reviewed draft');

  let captured;
  let release;
  let completed;
  const gotStale = new Promise(resolve => { captured = resolve; });
  const holdStale = new Promise(resolve => { release = resolve; });
  const finished = new Promise(resolve => { completed = resolve; });
  await page.route(url => url.pathname === '/api' + path, async route => {
    if (route.request().method() !== 'GET') return route.fallback();
    const response = await route.fetch();
    captured();
    await holdStale;
    try { await route.fulfill({ response }); }
    catch { /* Saving the edit can abort the older navigation request. */ }
    finally { completed(); }
  });
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await gotStale;
  try {
    await page.getByRole('button', { name: 'Save exchange settings' }).click();
    await expect(page.getByText('Exchange settings saved.')).toBeVisible();
    await expect(page.getByText('Reviewed draft', { exact: true })).toBeVisible();
  } finally {
    release();
    await finished;
  }
  await expect(page.getByText('Reviewed draft', { exact: true })).toBeVisible();
});

test('mobile: preferences, private empty inbox, invitation sharing and layout', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    deviceScaleFactor: 1, baseURL: 'http://127.0.0.1:5173' });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { configurable: true, value: async data => { window.lastShare = data; } });
  });
  const page = await context.newPage();
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Secret Santa, sorted.' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.getByText('Show snowfall', { exact: true })).toHaveCSS('flex-direction', 'row');
  await page.screenshot({ path: testInfo.outputPath('mobile-home.png'), fullPage: true });
  await signIn(page, 'Holly', '/settings');
  await expect(page.getByRole('heading', { name: 'Email preferences' })).toBeVisible();
  await page.getByRole('checkbox', { name: /Gifting day reminders/ }).check();
  await page.getByRole('button', { name: 'Save preferences' }).click();
  await expect(page.getByText('Preferences saved')).toBeVisible();
  await page.reload();
  await expect(page.getByRole('checkbox', { name: /Gifting day reminders/ })).toBeChecked();
  await page.getByRole('link', { name: /^Notifications/ }).click();
  await expect(page.getByRole('heading', { name: 'You’re all caught up' })).toBeVisible();
  await page.goto('/groups/new');
  await page.getByLabel('Group name').fill('Mobile exchange');
  await page.getByRole('button', { name: 'Create exchange' }).click();
  await expect(page.getByRole('heading', { name: 'Mobile exchange' })).toBeVisible();
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  expect(await page.evaluate(() => window.lastShare.url)).toContain('/join/');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await expect(page.locator('.winter-night')).toHaveCount(1);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  expect(await page.locator('.snowflake').first().evaluate(flake => getComputedStyle(flake).animationName)).toBe('none');
  await page.screenshot({ path: testInfo.outputPath('mobile-exchange.png'), fullPage: true });
  await context.close();
});

test('the notification badge pauses background polling and refreshes when the tab returns', async ({ page }) => {
  let statusRequests = 0;
  await page.clock.install();
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/notifications/status') statusRequests++;
  });
  await page.goto('/signin');
  const initial = page.waitForResponse(response => new URL(response.url()).pathname === '/api/notifications/status');
  await page.getByRole('button', { name: 'Avery', exact: true }).click();
  await initial;
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, value: true }));
  await page.clock.runFor(65_000);
  expect(statusRequests).toBe(1);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(() => statusRequests).toBe(2);
});
