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
    await page.locator('[name="password"]').fill('shell-fixture-password');
    await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    const nav = page.getByRole('navigation', { name: 'Điều hướng chính' });
    await nav.waitFor();
    assert.equal(await nav.getByRole('link', { name: 'Trang chủ' }).getAttribute('aria-current'), 'page');
    await nav.getByRole('link', { name: 'Kết nối' }).click();
    await page.waitForURL(origin + '/friends');
    await page.goto(origin + '/');
    await page.getByRole('search').getByRole('textbox', { name: 'Tìm kiếm' }).fill(username);
    await page.getByRole('search').getByRole('textbox', { name: 'Tìm kiếm' }).press('Enter');
    await page.waitForURL(origin + '/search?q=' + username);
    await page.getByRole('link', { name: new RegExp('@' + username) }).waitFor();

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(origin + '/');
    await page.getByRole('button', { name: 'Mở menu điều hướng' }).click();
    const drawer = page.getByRole('dialog', { name: 'Điều hướng' });
    await drawer.getByRole('navigation', { name: 'Điều hướng chính' }).getByRole('link', { name: 'Kết nối' }).click();
    await page.waitForURL(origin + '/friends');
    await drawer.waitFor({ state: 'detached' });
    await page.goto(origin + '/');
    await page.getByRole('link', { name: 'Tìm kiếm' }).click();
    await page.waitForURL(origin + '/search');
    await page.goto(origin + '/');
    const account = page.getByRole('button', { name: 'Tài khoản', exact: true });
    await account.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'Menu tài khoản' });
    await dialog.waitFor();
    const profile = dialog.locator('a[href="/u/' + username + '"]');
    await profile.waitFor();
    await profile.press('Escape');
    await dialog.waitFor({ state: 'detached' });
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
    console.log('PASS UI03 home navigation, desktop search, mobile drawer, account menu and authenticated logout.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
