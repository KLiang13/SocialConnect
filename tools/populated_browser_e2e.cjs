const assert = require('node:assert/strict');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const [origin, output, disposable] = process.argv.slice(2);
assert.ok(/^http:\/\/localhost:\d+$/.test(origin) && output && disposable === '--disposable');

async function check(page) {
  page.setDefaultTimeout(15000);
  await page.goto(origin + '/login');
  await page.locator('[name=email]').fill('alice@example.test');
  await page.locator('[name=password]').fill('SocialConnectDemo!2026');
  await page.locator('button[type=submit]').click();
  await page.waitForURL(origin + '/');
  await page.getByRole('article').first().waitFor();
  await page.goto(origin + '/posts/new');
  const body = 'https://example.invalid/' + 'x'.repeat(100);
  await page.getByLabel('Nội dung bài viết').fill(body);
  await page.getByRole('button', { name: 'Đăng', exact: true }).click();
  await page.waitForURL(/\/posts\/[0-9a-f-]{36}$/);
  const detail = new URL(page.url()).pathname;
  await page.goto(origin + '/messages');
  const thread = await page.getByRole('link', { name: /Minh Bảo/ }).getAttribute('href');
  assert.match(thread, /^\/messages\/[0-9a-f-]{36}$/);
  const errors = [];
  for (const theme of ['light', 'dark']) {
    await page.evaluate(value => localStorage.setItem('socialconnect-theme', value), theme);
    for (const [name, route, selector] of [
      ['home', '/', 'article'], ['profile', '/u/alice', 'article'],
      ['messages', '/messages', 'text=Hẹn cuối tuần'], ['detail', detail, 'article'],
      ['thread', thread, 'text=Bạn đến lúc mấy giờ?'],
    ]) {
      await page.goto(origin + route);
      await page.locator(selector).first().waitFor();
      if (name === 'profile') {
        assert.doesNotMatch(await page.locator('main').innerText(), /\b0 bạn bè/);
      }
      if (name === 'detail') await page.getByText(body, { exact: true }).first().waitFor();
      assert.equal(await page.locator('html').getAttribute('data-theme'), theme);
      for (const width of [320, 390, 768, 1366]) {
        await page.setViewportSize({ width, height: 850 });
        if (name === 'thread' && width === 320) {
          const chooser = page.waitForEvent('filechooser');
          await page.getByRole('button', { name: 'Ảnh hoặc video' }).click();
          await (await chooser).setFiles({ name: 'test.png', mimeType: 'image/png', buffer: await page.screenshot() });
          const send = page.getByRole('button', { name: 'Gửi', exact: true });
          await page.getByText('test.png', { exact: true }).waitFor();
          assert.ok(await send.isEnabled());
          await page.getByRole('button', { name: 'Bỏ tệp' }).click();
          assert.ok(await send.isDisabled());
        }
        await page.evaluate(() => document.fonts.ready.then(() => true));
        const overflow = await page.evaluate(() => {
          const bad = [...document.querySelectorAll('main p,main article')].filter(el =>
            el.clientWidth && el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX === 'visible');
          return [document.documentElement.scrollWidth, ...bad.slice(0, 3).map(el => el.className)];
        });
        if (overflow.length > 1 || overflow[0] > width) errors.push({ theme, name, width, overflow });
        if (width === 320 || width === 1366) await page.screenshot({ path: join(output, name + theme + width + '.png') });
      }
      console.log('Checked', name, theme);
    }
  }
  assert.deepEqual(errors, []);
}

(async () => {
  mkdirSync(output, { recursive: true });
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try { await check(await browser.newPage()); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
