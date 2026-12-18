/* Exercise desktop and mobile navigation against a disposable local app. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');

const origin = process.argv[2];
if (!/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') || !process.argv.includes('--disposable')) {
  throw new Error('Pass a disposable loopback origin and --disposable.');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const username = 'shell_' + randomBytes(5).toString('hex');
    await page.goto(origin + '/register');
    await page.getByLabel('Tên hiển thị').fill('Bạn kiểm thử điều hướng');
    await page.getByLabel('Tên người dùng').fill(username);
    await page.getByLabel('Email').fill(username + '@example.invalid');
    await page.getByLabel('Mật khẩu', { exact: true }).fill('shell-fixture-password');
    await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    const nav = page.getByRole('navigation', { name: 'Điều hướng chính' });
    await nav.waitFor();
    assert.equal(await nav.evaluate(element => getComputedStyle(element).display), 'flex');
    assert.equal(await nav.getByRole('link', { name: 'Trang chủ' }).getAttribute('aria-current'), 'page');
    await nav.getByRole('link', { name: 'Kết nối' }).click();
    await page.waitForURL(origin + '/friends');
    await page.goto(origin + '/');
    await nav.getByRole('link', { name: 'Tìm kiếm' }).click();
    await page.waitForURL(origin + '/search');
    await page.getByLabel('Từ khóa').fill(username);
    await page.getByRole('button', { name: 'Tìm kiếm', exact: true }).click();
    await page.getByRole('link', { name: new RegExp('@' + username) }).waitFor();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/');
    await nav.waitFor();
    assert.equal(await nav.evaluate(element => getComputedStyle(element).display), 'grid');
    assert.equal(await nav.evaluate(element => element.scrollWidth <= element.clientWidth), true);
    await nav.getByRole('link', { name: 'Tin nhắn' }).click();
    await page.waitForURL(origin + '/messages');
    await page.goto(origin + '/');
    const account = page.getByRole('button', { name: 'Tài khoản', exact: true });
    await account.press('Enter');
    assert.equal(await account.getAttribute('aria-expanded'), 'true');
    const profile = page.getByRole('link', { name: 'Hồ sơ', exact: true });
    await profile.waitFor();
    await profile.press('Escape');
    assert.equal(await account.getAttribute('aria-expanded'), 'false');
    assert.equal(await account.evaluate(element => element === document.activeElement), true);
    await account.click();
    await profile.click();
    await page.waitForURL(origin + '/u/' + username);
    await page.goto(origin + '/');
    await account.click();
    const [logout] = await Promise.all([
      page.waitForResponse(response => response.url() === origin + '/api/v1/auth/logout'),
      page.getByRole('button', { name: 'Đăng xuất', exact: true }).click(),
    ]);
    assert.equal(logout.status(), 204);
    await page.waitForURL(origin + '/login');
    assert.equal((await page.request.get(origin + '/api/v1/me')).status(), 401);
    console.log('PASS UI03 home navigation, desktop search, mobile links, account disclosure and authenticated logout.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
