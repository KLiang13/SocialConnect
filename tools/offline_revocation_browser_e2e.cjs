/* R10: a missed WebSocket revocation is recovered when the browser reconnects. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const origin = process.argv[2];
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin ?? '') && process.argv.includes('--disposable'));

async function signup(page) {
  const username = 'r10_' + randomBytes(5).toString('hex');
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(username);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.locator('[name="password"]').fill('r10-fixture-password');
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
    const b = await bContext.newPage();
    const aid = await signup(a);
    const bid = await signup(b);
    assert.equal((await write(a, 'POST', '/friends/requests/' + bid)).status(), 201);
    assert.equal((await write(b, 'PUT', '/friends/' + aid)).status(), 200);
    await a.goto(origin + '/posts/new');
    const marker = 'Bài R10 ' + randomBytes(5).toString('hex');
    await a.getByLabel('Nội dung bài viết').fill(marker);
    await a.getByRole('button', { name: 'Đăng', exact: true }).click();
    await a.waitForURL(/\/posts\/[0-9a-f-]+$/);
    const postId = a.url().split('/').pop();
    await b.goto(origin + '/');
    await b.getByText(marker).waitFor();
    await bContext.setOffline(true);
    assert.equal((await write(a, 'PUT', '/blocks/' + bid)).status(), 204);
    assert.equal(await b.getByText(marker).isVisible(), true);
    await bContext.setOffline(false);
    await b.bringToFront();
    await b.getByText(marker).waitFor({ state: 'hidden', timeout: 20000 });
    assert.equal((await b.request.get(origin + '/api/v1/posts/' + postId)).status(), 404);
    console.log('PASS R10 missed offline revocation recovered after reconnect/focus and fresh GET denied');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
