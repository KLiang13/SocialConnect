/* AC02–03: independent cookie jars, real settings controls and private media. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');

const origin = process.argv[2];
if (!/^http:\/\/localhost:\d+$/.test(origin) || !process.argv.includes('--disposable')) {
  throw new Error('Use the disposable Compose browser runner.');
}
const api = origin + '/api/v1';
const username = 'settings_' + randomBytes(6).toString('hex');
const credentials = { email: username + '@example.invalid', password: 'synthetic-password-one' };
const next = { ...credentials, password: 'synthetic-password-two' };

async function write(context, path, data, status, overrides = {}) {
  const csrf = await context.request.get(api + '/auth/csrf');
  assert.equal(csrf.status(), 200);
  const headers = { Origin: origin, 'X-CSRF-Token': (await csrf.json()).data.token, ...overrides };
  const response = await context.request.fetch(api + path, {
    method: path === '/me' ? 'PATCH' : 'POST', data, headers,
  });
  assert.equal(response.status(), status, path + ' returned ' + response.status());
  if (status < 300 && status !== 204) return (await response.json()).data;
}

async function read(context, path, status = 200) {
  const response = await context.request.get(api + path);
  assert.equal(response.status(), status, path + ' returned ' + response.status());
  if (status === 200) return (await response.json()).data;
}

async function profile(page, other, person) {
  const owner = page.context();
  await page.getByLabel('Tên hiển thị').fill('Updated profile');
  await page.getByLabel('Giới thiệu').fill('Browser fixture');
  await page.getByRole('button', { name: 'Lưu hồ sơ' }).click();
  await page.getByText('Đã lưu hồ sơ.').waitFor();
  await write(other, '/me', { id: person.id, displayName: 'Wrong owner' }, 422);
  const publicView = await read(other, '/users/' + person.id);
  assert.equal(publicView.displayName, 'Updated profile');
  assert.equal(publicView.bio, 'Browser fixture');
  assert.equal('email' in publicView, false);

  for (const [key, label] of [['avatarMediaId', 'ảnh đại diện'], ['coverMediaId', 'ảnh bìa']]) {
    let previous;
    for (const color of ['red', 'blue']) {
      const png = await page.evaluate(color => {
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 8, 8);
        return canvas.toDataURL().split(',')[1];
      }, color);
      const [patch] = await Promise.all([
        page.waitForResponse(r => r.url() === api + '/me' && r.request().method() === 'PATCH'),
        page.getByLabel('Chọn ' + label).setInputFiles({
          name: color + '.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
        }),
      ]);
      assert.equal(patch.status(), 200);
      const id = (await patch.json()).data[key];
      assert.ok(id && id !== previous);
      await page.locator('img[src="/api/v1/media/' + id + '"]').waitFor();
      assert.equal((await read(other, '/users/' + person.id))[key], id);
      if (previous) {
        await read(owner, '/media/' + previous, 404);
        await read(other, '/media/' + previous, 404);
        await write(owner, '/me', { [key]: previous }, 422);
      }
      previous = id;
    }
    await page.getByRole('button', { name: 'Gỡ ' + label }).click();
    await page.getByText('Đã gỡ ảnh.').waitFor();
    assert.equal((await read(owner, '/me'))[key], null);
    await read(owner, '/media/' + previous, 404);
  }
  console.log('PASS UI04 profile edit, peer isolation, avatar and cover upload, replacement, removal and no reuse');
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const owner = await browser.newContext();
    const peer = await browser.newContext();
    const second = await browser.newContext();
    for (const context of [owner, peer, second]) context.setDefaultTimeout(15000);
    await read(second, '/me', 401);
    const person = await write(owner, '/auth/signup', { ...credentials, username, displayName: 'Owner' }, 201);
    await write(peer, '/auth/signup', {
      ...credentials, email: 'peer_' + credentials.email, username: 'peer_' + username, displayName: 'Peer',
    }, 201);
    const login = (context, data = credentials, status = 200) => write(context, '/auth/login', data, status);
    await login(second);
    const cookie = (await second.cookies(origin)).find(c => c.name === 'sc_session');
    assert.ok(cookie?.httpOnly && cookie.sameSite === 'Lax' && cookie.path === '/' && !cookie.secure);
    await write(owner, '/me', { bio: 'forbidden' }, 403, { Origin: 'https://wrong.invalid' });
    await write(owner, '/me', { bio: 'forbidden' }, 403, { 'X-CSRF-Token': 'invalid' });
    assert.notEqual((await read(owner, '/me')).bio, 'forbidden');
    const page = await owner.newPage();
    const otherPage = await second.newPage();
    await otherPage.goto(origin + '/settings');
    await otherPage.getByText('Phiên hiện tại', { exact: false }).waitFor();
    await page.goto(origin + '/settings');
    await profile(page, peer, person);
    const current = page.getByRole('listitem').filter({ hasText: 'Phiên hiện tại' });
    const remote = page.getByRole('listitem').filter({ hasNotText: 'Phiên hiện tại' });
    await remote.getByRole('button', { name: 'Thu hồi' }).click();
    await page.getByText('Đã thu hồi phiên.').waitFor();
    await read(second, '/me', 401);
    await read(owner, '/me');
    await current.getByRole('button', { name: 'Thu hồi' }).click();
    await page.waitForURL(origin + '/login');
    await read(owner, '/me', 401);
    await login(owner);
    await login(second);
    await page.goto(origin + '/settings');
    await page.getByLabel('Mật khẩu hiện tại').fill(credentials.password);
    await page.getByLabel('Mật khẩu mới').fill(next.password);
    await page.getByRole('button', { name: 'Đổi mật khẩu' }).click();
    await page.waitForURL(origin + '/login');
    await read(owner, '/me', 401);
    await read(second, '/me', 401);
    await login(owner, credentials, 401);
    await login(owner, next);
    await login(second, next);
    await page.goto(origin + '/settings');
    await page.getByRole('button', { name: 'Đăng xuất mọi phiên' }).click();
    await page.waitForURL(origin + '/login');
    await read(owner, '/me', 401);
    await read(second, '/me', 401);
    console.log('PASS UI05 AC02 two contexts, cookie flags, CSRF/Origin, remote/current/all revocation, password rotation and old credential denial');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
