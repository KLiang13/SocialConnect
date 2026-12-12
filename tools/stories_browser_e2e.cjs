/* Use only with a fresh loopback Compose project. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');

const origin = process.argv[2];
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') && process.argv.includes('--disposable'));

async function signup(page, displayName) {
  const username = 'st_' + randomBytes(5).toString('hex');
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(displayName);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('browser-story-fixture');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('heading', { name: 'Xin chào, ' + displayName }).waitFor();
  return username;
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const pages = [];
    for (let i = 0; i < 3; i++) pages.push(await (await browser.newContext({ viewport: { width: i ? 1280 : 390, height: 844 } })).newPage());
    const [author, friend, outsider] = pages;
    const an = await signup(author, 'Chủ tin'), fn = await signup(friend, 'Bạn xem tin');
    await signup(outsider, 'Người ngoài');
    await author.goto(origin + '/u/' + fn);
    await author.getByRole('button', { name: 'Kết bạn', exact: true }).click();
    await author.getByRole('button', { name: 'Hủy lời mời', exact: true }).waitFor();
    await friend.goto(origin + '/u/' + an);
    await friend.getByRole('button', { name: 'Chấp nhận', exact: true }).click();
    await friend.getByRole('button', { name: 'Hủy kết bạn', exact: true }).waitFor();
    await author.goto(origin);
    await author.getByRole('button', { name: 'Tạo tin', exact: true }).click();
    await author.getByLabel('Nội dung tin').fill('Tin thử nghiệm dành cho bạn bè');
    const encoded = await author.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 32;
      const context = canvas.getContext('2d');
      context.fillStyle = '#0866e5';
      context.fillRect(0, 0, 32, 32);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await author.getByLabel('Ảnh hoặc video cho tin').setInputFiles({
      name: 'synthetic.png', mimeType: 'image/png', buffer: Buffer.from(encoded, 'base64'),
    });
    await author.getByRole('button', { name: 'Đăng tin', exact: true }).click();
    await author.waitForURL('**/stories/*');
    const url = author.url();
    await author.getByRole('heading', { name: 'Tin của Chủ tin', exact: true }).waitFor();
    await outsider.goto(url);
    await outsider.getByRole('alert').filter({ hasText: 'Tin đã hết hạn hoặc bạn không còn quyền xem.' }).waitFor();
    await friend.goto(origin);
    await friend.getByRole('region', { name: 'Tin', exact: true }).getByRole('link', { name: /Chủ tin/ }).click();
    await friend.getByText('Tin thử nghiệm dành cho bạn bè', { exact: true }).waitFor();
    await friend.waitForFunction(() => document.querySelector('img[alt="Ảnh trong tin"]')?.naturalWidth === 32);
    await friend.getByRole('button', { name: 'Tạm dừng', exact: true }).click();
    await friend.getByRole('button', { name: 'Tiếp tục xem', exact: true }).waitFor();
    assert.equal(await friend.getByRole('button', { name: /Người xem/ }).count(), 0);
    const storyApi = url.replace('/stories/', '/api/v1/stories/');
    await friend.waitForFunction(async path => (await (await fetch(path, { cache: 'no-store' })).json()).data?.viewed === true, storyApi);
    await friend.reload();
    await friend.getByText('Tin thử nghiệm dành cho bạn bè', { exact: true }).waitFor();
    await author.reload();
    await author.getByRole('button', { name: 'Người xem (1)', exact: true }).click();
    await author.getByRole('region', { name: 'Danh sách người xem' }).getByRole('link', { name: 'Bạn xem tin' }).waitFor();
    await author.getByRole('button', { name: 'Xóa tin', exact: true }).click();
    await author.getByRole('button', { name: 'Xác nhận xóa', exact: true }).click();
    await author.waitForURL(origin + '/');
    await friend.getByRole('alert').filter({ hasText: 'Tin đã hết hạn hoặc bạn không còn quyền xem.' }).waitFor();
    console.log('PASS story audience, image, pause, idempotent view receipt, owner viewer list and live delete revocation');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
