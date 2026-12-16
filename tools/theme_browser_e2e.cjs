const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const [origin, output, disposable] = process.argv.slice(2);
assert.ok(/^http:\/\/localhost:[0-9]+$/.test(origin ?? '') && output && disposable === '--disposable');

async function expectTheme(page, theme) {
  await page.waitForFunction(value => document.documentElement.dataset.theme === value, theme);
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const context = await browser.newContext({ colorScheme: 'light' });
    const settings = await context.newPage();
    const username = 'theme_' + randomBytes(5).toString('hex');
    await settings.goto(origin + '/register');
    await settings.getByLabel('Tên hiển thị').fill('Chủ đề thử nghiệm');
    await settings.getByLabel('Tên người dùng').fill(username);
    await settings.getByLabel('Email').fill(username + '@example.invalid');
    await settings.getByLabel('Mật khẩu', { exact: true }).fill('theme-fixture-password');
    await settings.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    await settings.getByRole('heading', { name: 'Xin chào, Chủ đề thử nghiệm' }).waitFor();
    await settings.goto(origin + '/settings');
    const control = settings.getByRole('combobox', { name: 'Chủ đề', exact: true });
    await control.waitFor();
    assert.equal(await control.inputValue(), 'system');
    await expectTheme(settings, 'light');

    const feed = await context.newPage();
    await feed.goto(origin);
    await feed.getByRole('heading', { name: 'Xin chào, Chủ đề thử nghiệm' }).waitFor();
    await control.selectOption('dark');
    await expectTheme(settings, 'dark');
    await expectTheme(feed, 'dark');
    await settings.reload();
    await expectTheme(settings, 'dark');
    assert.equal(await control.inputValue(), 'dark');

    mkdirSync(output, { recursive: true });
    for (const theme of ['light', 'dark']) {
      await control.selectOption(theme);
      await expectTheme(feed, theme);
      for (const width of [320, 390, 768, 1024, 1440]) {
        await feed.setViewportSize({ width, height: 900 });
        assert.equal(await feed.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
          `Feed horizontal overflow at ${width}px, ${theme}`);
        await feed.screenshot({ path: join(output, `feed-${theme}-${width}.png`), animations: 'disabled' });
      }
    }

    await control.selectOption('system');
    await settings.emulateMedia({ colorScheme: 'dark' });
    await expectTheme(settings, 'dark');
    await settings.emulateMedia({ colorScheme: 'light' });
    await expectTheme(settings, 'light');
    console.log('PASS theme persistence, tab synchronization, system preference, and feed screenshots at five widths');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
