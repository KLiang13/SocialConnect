/* R09: changing identity must discard private UI, pending reads and old session state. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const origin = process.argv[2];
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin ?? '') && process.argv.includes('--disposable'));

async function signup(page, prefix) {
  const username = prefix + randomBytes(5).toString('hex');
  const password = 'r09-fixture-password';
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(username);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.locator('[name="password"]').fill(password);
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('button', { name: 'Tài khoản' }).waitFor();
  return { username, password };
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const second = await browser.newPage();
    const first = await signup(page, 'r09a_');
    const next = await signup(second, 'r09b_');
    await page.goto(origin + '/posts/new');
    const marker = 'Riêng tư R09 ' + randomBytes(5).toString('hex');
    await page.getByLabel('Nội dung bài viết').fill(marker);
    await page.locator('select[name="audience"]').selectOption('only_me');
    await page.getByRole('button', { name: 'Đăng', exact: true }).click();
    await page.waitForURL(/\/posts\/[0-9a-f-]+$/);
    const oldPost = page.url();
    const observerContext = await browser.newContext();
    await observerContext.addCookies(await context.cookies());
    const observer = await observerContext.newPage();
    await observer.goto(origin + '/login');
    await observer.evaluate(async () => {
      const url = new URL('/ws', location.href);
      url.protocol = 'ws:';
      const probe = { frames: [], closed: false };
      window.scProbe = probe;
      const socket = new WebSocket(url);
      await new Promise((resolve, reject) => {
        socket.onerror = reject;
        socket.onmessage = message => {
          const type = JSON.parse(message.data).type;
          probe.frames.push(type);
          if (type === 'ready') resolve();
        };
      });
      socket.onclose = () => { probe.closed = true; };
    });
    await page.goto(origin + '/');
    await page.getByText(marker).waitFor();
    const otherTab = await context.newPage();
    await otherTab.goto(origin + '/');
    await otherTab.getByText(marker).waitFor();
    let release;
    let captured;
    const held = new Promise(resolve => { release = resolve; });
    const capturedPromise = new Promise(resolve => { captured = resolve; });
    await page.route('**/api/v1/feed?mode=latest', async route => {
      const old = await route.fetch();
      captured();
      await held;
      try { await route.fulfill({ response: old }); } catch { /* navigation can cancel the old request */ }
    }, { times: 1 });
    await page.getByRole('button', { name: 'Mới nhất' }).click();
    await capturedPromise;
    await page.getByRole('button', { name: 'Tài khoản' }).click();
    await page.getByRole('dialog', { name: 'Menu tài khoản' }).getByRole('button', { name: 'Đăng xuất' }).click();
    await page.waitForURL(origin + '/login');
    await otherTab.getByText(marker).waitFor({ state: 'hidden' });
    await otherTab.waitForFunction(() => document.querySelector('form input[name="password"]'));
    await observer.waitForFunction(() => window.scProbe?.closed && window.scProbe.frames.includes('session.revoked'), null, { timeout: 30000 });
    const previousFrameCounts = await observer.evaluate(() => window.scProbe.frames.length);
    await page.getByLabel('Email').fill(next.username + '@example.invalid');
    await page.locator('[name="password"]').fill(next.password);
    await page.getByRole('button', { name: 'Đăng nhập', exact: true }).click();
    await page.getByRole('button', { name: 'Tài khoản' }).waitFor();
    await otherTab.getByRole('button', { name: 'Tài khoản' }).waitFor();
    assert.equal(await otherTab.getByText(marker).count(), 0);
    release();
    await page.goBack({ waitUntil: 'commit' });
    await page.waitForLoadState('networkidle');
    assert.equal(await page.getByText(marker).count(), 0);
    await page.goForward({ waitUntil: 'commit' });
    await page.waitForLoadState('networkidle');
    await page.reload();
    assert.equal(await page.getByText(marker).count(), 0);
    assert.equal((await page.request.get(origin + '/api/v1/me')).status(), 200);
    assert.equal((await (await page.request.get(origin + '/api/v1/me')).json()).data.username, next.username);
    assert.equal((await page.request.get(oldPost.replace(origin, origin + '/api/v1'))).status(), 404);
    assert.equal(await observer.evaluate(() => window.scProbe.frames.length), previousFrameCounts, 'old socket received a frame after account switch');
    console.log('PASS R09 private content absent after identity switch, pending read, history and reload');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
