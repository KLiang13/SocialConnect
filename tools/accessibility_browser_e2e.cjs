// Install separately with npm install --prefix artifacts/verification/a11y-tools --ignore-scripts axe-core@4.10.3
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const axe = require('../artifacts/verification/a11y-tools/node_modules/axe-core');
const [origin, disposable] = process.argv.slice(2);
assert.ok(/^http:\/\/localhost:\d+$/.test(origin) && disposable === '--disposable');

async function review(page) {
  page.setDefaultTimeout(10000);
  const issues = [];
  async function scan(name) {
    await page.evaluate(() => document.fonts.ready.then(() => true));
    await page.addScriptTag({ content: axe.source });
    const violations = await page.evaluate(async () => {
      const result = await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] },
      });
      return result.violations.map(v => [v.id, v.nodes.length, v.nodes.map(n => [n.target, n.failureSummary])]);
    });
    console.log(name, JSON.stringify(violations));
    if (violations.length) issues.push(name);
  }
  await page.goto(origin + '/login');
  await page.locator('[name=email]').fill('alice@example.test');
  await scan('login');
  await page.locator('[name=password]').fill('SocialConnectDemo!2026');
  await page.locator('[name=password]').press('Enter');
  await page.waitForURL(origin + '/');
  await page.getByRole('article').first().waitFor();
  const button = name => page.getByRole('button', { name, exact: true });
  await button('Tài khoản').waitFor();
  await scan('home');
  // 1280x720 at 200% browser zoom gives a 640x360 CSS viewport.
  await page.setViewportSize({ width: 640, height: 360 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 640);
  for (const [name, title] of [['Tài khoản', 'Menu tài khoản'], ['Tin nhắn', 'Tin nhắn'],
    ['Thông báo', 'Thông báo'], ['Mở menu điều hướng', 'Điều hướng']]) {
    const trigger = button(name);
    const dialog = page.getByRole('dialog', { name: title, exact: true });
    await trigger.press('Enter');
    await dialog.waitFor();
    await page.keyboard.press('Tab');
    assert.ok(await dialog.evaluate(el => el.contains(document.activeElement)), title);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'detached' });
    await page.waitForFunction(label => document.activeElement?.getAttribute('aria-label') === label, name);
    console.log('PASS keyboard', title);
  }
  await page.setViewportSize({ width: 320, height: 700 });
  await button('Mở menu điều hướng').press('Enter');
  const drawer = page.getByRole('dialog', { name: 'Điều hướng' });
  await drawer.getByRole('link', { name: 'Nhóm', exact: true }).press('Enter');
  await page.waitForURL(origin + '/groups');
  await drawer.waitFor({ state: 'detached' });
  await page.getByRole('navigation', { name: 'Mục nhóm' }).waitFor();
  await scan('groups');
  await page.evaluate(() => localStorage.setItem('socialconnect-theme', 'dark'));
  await page.goto(origin + '/');
  await page.getByRole('article').first().waitFor();
  await scan('home-dark');
  assert.deepEqual(issues, []);
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try { await review(await browser.newPage({ reducedMotion: 'reduce' })); }
  finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
