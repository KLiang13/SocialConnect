const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const [origin, output, disposable] = process.argv.slice(2);
assert.ok(/^http:\/\/localhost:\d+$/.test(origin) && output && disposable === '--disposable');

async function review(page) {
  page.setDefaultTimeout(12000);
  await page.goto(origin + '/register');
  const fields = { username: 'layout_check', displayName: 'Nguyễn Minh Anh',
    email: 'layout@example.invalid', password: 'layout-test-password' };
  for (const [name, value] of Object.entries(fields)) {
    await page.locator('input[name=' + name + ']').fill(value);
  }
  await page.locator('button[type=submit]').click();
  await page.waitForURL(origin + '/');
  for (const [route, empty] of Object.entries({
    '/': 'Chưa có bài viết trong bảng tin.',
    '/friends': 'Danh sách trống.',
    '/groups': 'Chưa có hoạt động từ nhóm của bạn.',
    '/pages': 'Không có Trang.',
    '/notifications': 'Chưa có thông báo.',
  })) {
    await page.goto(origin + route);
    await page.getByRole('heading', { name: empty, level: 2 }).waitFor();
    await page.getByRole('button', { name: 'Tài khoản', exact: true }).waitFor();
    assert.equal(await page.locator('h1').count(), 1);
    for (const width of [1366, 768, 640, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await page.evaluate(() => document.fonts.ready.then(() => true));
      const bounds = await page.evaluate(() => {
        const controls = document.querySelectorAll('header.fixed a, header.fixed button, header.fixed input, nav[aria-label="Mục nhóm"] button');
        return [document.documentElement.scrollWidth, ...[...controls].filter(el => {
          const r = el.getBoundingClientRect();
          return r.width && (r.left < 0 || r.right > innerWidth || r.width < 24);
        }).map(el => el.outerHTML.slice(0, 90))];
      });
      assert.deepEqual(bounds, [width], route + ' at ' + width + 'px: ' + JSON.stringify(bounds));
      if (width === 320 || width === 1366) {
        await page.screenshot({ path: join(output, (route.slice(1) || 'home') + width + '.png') });
      }
    }
    if (route === '/') {
      await page.getByRole('button', { name: 'Tạo tin', exact: true }).click();
      await page.getByLabel('Nội dung tin').waitFor();
      await page.getByRole('region', { name: 'Tin', exact: true }).getByRole('button', { name: 'Đóng' }).click();
      await page.getByRole('link', { name: 'Tìm kiếm', exact: true }).press('Enter');
      await page.getByLabel('Từ khóa').waitFor();
    }
    if (route === '/groups') {
      const nav = page.getByRole('navigation', { name: 'Mục nhóm' });
      for (const name of ['Khám phá', 'Nhóm của bạn', 'Bảng tin']) {
        const button = nav.getByRole('button', { name, exact: true });
        await button.click();
        await nav.locator('[aria-current=page]').filter({ hasText: name }).waitFor();
      }
    }
    console.log('PASS', route, '320–1366px');
  }
}

(async () => {
  mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try { await review(await browser.newPage()); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
