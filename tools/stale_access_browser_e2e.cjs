/* R08: an already fetched friends-only feed response must never restore revoked content. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const origin = process.argv[2];
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin ?? '') && process.argv.includes('--disposable'));

async function signup(page, name) {
  const username = 'r08_' + randomBytes(5).toString('hex');
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(name);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.locator('[name="password"]').fill('r08-fixture-password');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('button', { name: 'Tài khoản' }).waitFor();
  return (await (await page.request.get(origin + '/api/v1/me')).json()).data.id;
}
async function write(page, method, path) {
  const csrf = (await (await page.request.get(origin + '/api/v1/auth/csrf')).json()).data.token;
  return page.request.fetch(origin + '/api/v1' + path, { method, headers: { Origin: origin, 'X-CSRF-Token': csrf } });
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const aContext = await browser.newContext();
    const bContext = await browser.newContext();
    const a = await aContext.newPage();
    const aSecond = await aContext.newPage();
    const b = await bContext.newPage();
    const aid = await signup(a, 'Người A R08');
    const bid = await signup(b, 'Người B R08');
    assert.equal((await write(aSecond, 'POST', '/friends/requests/' + bid)).status(), 201);
    assert.equal((await write(b, 'PUT', '/friends/' + aid)).status(), 200);
    await b.goto(origin + '/posts/new');
    const marker = 'Bài riêng R08 ' + randomBytes(5).toString('hex');
    await b.getByLabel('Nội dung bài viết').fill(marker);
    await b.locator('select[name="audience"]').selectOption('friends');
    await b.getByRole('button', { name: 'Đăng', exact: true }).click();
    await b.waitForURL(/\/posts\/[0-9a-f-]+$/);
    const postId = b.url().split('/').pop();
    assert.equal((await (await b.request.get(origin + '/api/v1/posts/' + postId)).json()).data.audience, 'friends');
    await a.goto(origin + '/');
    await a.getByText(marker).waitFor();
    let release;
    let captured;
    const held = new Promise(resolve => { release = resolve; });
    const capturedPromise = new Promise(resolve => { captured = resolve; });
    let refreshed;
    const refreshedPromise = new Promise(resolve => { refreshed = resolve; });
    let intercepted = false;
    await a.route('**/api/v1/feed?mode=latest', async route => {
      if (intercepted) {
        const fresh = await route.fetch();
        await route.fulfill({ response: fresh });
        refreshed();
        return;
      }
      intercepted = true;
      const old = await route.fetch();
      assert.equal(old.status(), 200);
      assert.ok(JSON.stringify(await old.json()).includes(marker));
      captured();
      await held;
      await route.fulfill({ response: old, headers: { ...old.headers(), 'x-sc-test-held': '1' } });
    });
    await a.getByRole('button', { name: 'Mới nhất' }).click();
    await capturedPromise;
    assert.equal((await write(aSecond, 'PUT', '/blocks/' + bid)).status(), 204);
    await a.bringToFront();
    await refreshedPromise;
    const oldArrived = a.waitForResponse(response => response.headers()['x-sc-test-held'] === '1');
    release();
    await oldArrived;
    await a.waitForLoadState('networkidle');
    await a.getByRole('status').waitFor({ state: 'hidden' });
    assert.equal(await a.getByText(marker).count(), 0);
    assert.equal((await a.request.get(origin + '/api/v1/posts/' + postId)).status(), 404);
    console.log('PASS R08 delayed old feed ignored after block, second tab revocation and fresh GET denial');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
