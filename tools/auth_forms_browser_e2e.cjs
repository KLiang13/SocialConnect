/* Exercise both real auth forms on an isolated loopback Compose project. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');

const origin = process.argv[2];
if (!/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') || !process.argv.includes('--disposable')) {
  throw new Error('Pass a disposable loopback origin and --disposable.');
}

const suffix = randomBytes(6).toString('hex');
const username = 'auth_' + suffix;
const email = username + '@example.invalid';
const password = 'auth-fixture-password';

async function toggle(page) {
  const input = page.getByLabel('Mật khẩu', { exact: true });
  assert.equal(await input.getAttribute('type'), 'password');
  await page.getByRole('button', { name: 'Hiện mật khẩu' }).click();
  assert.equal(await input.getAttribute('type'), 'text');
  const hide = page.getByRole('button', { name: 'Ẩn mật khẩu' });
  assert.equal(await hide.getAttribute('aria-pressed'), 'true');
  await hide.press('Enter');
  assert.equal(await input.getAttribute('type'), 'password');
}

async function submit(page, path, label, status) {
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === origin + '/api/v1/auth/' + path && r.request().method() === 'POST'),
    page.getByRole('button', { name: label, exact: true }).click(),
  ]);
  assert.equal(response.status(), status);
  console.log('Verified', path, status);
  return response;
}

async function fillSignup(page, name, address) {
  await page.getByLabel('Tên hiển thị').fill('Tài khoản kiểm thử');
  await page.getByLabel('Tên người dùng').fill(name);
  await page.getByLabel('Email').fill(address);
  await page.getByLabel('Mật khẩu', { exact: true }).fill(password);
}

(async () => {
  const browser = await chromium.launch({
    channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined,
    args: ['--no-sandbox'],
  });
  try {
    const registration = await browser.newContext();
    registration.setDefaultTimeout(15000);
    const page = await registration.newPage();
    await page.goto(origin + '/login');
    await toggle(page);
    await page.getByRole('link', { name: 'Chưa có tài khoản? Đăng ký' }).click();
    await page.waitForURL(origin + '/register');
    await toggle(page);
    await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
    assert.equal(await page.locator('form').evaluate(form => form.checkValidity()), false);
    await fillSignup(page, username, email);
    await submit(page, 'signup', 'Tạo tài khoản', 201);
    await page.waitForURL(origin + '/');
    await page.getByRole('heading', { name: 'Xin chào, Tài khoản kiểm thử' }).waitFor();
    await registration.close();

    const guest = await browser.newContext();
    guest.setDefaultTimeout(15000);
    assert.equal((await guest.request.get(origin + '/api/v1/me')).status(), 401);
    const duplicate = await guest.newPage();
    await duplicate.goto(origin + '/register');
    for (const [user, address] of [[username + '_x', email], [username, 'other_' + email]]) {
      await fillSignup(duplicate, user, address);
      await submit(duplicate, 'signup', 'Tạo tài khoản', 409);
      await duplicate.locator('form').getByRole('alert').waitFor();
      assert.equal(duplicate.url(), origin + '/register');
    }
    await duplicate.getByRole('link', { name: 'Đã có tài khoản? Đăng nhập' }).click();
    await duplicate.waitForURL(origin + '/login');
    await duplicate.getByLabel('Email').fill(email);
    await duplicate.getByLabel('Mật khẩu', { exact: true }).fill('wrong');
    const badLogin = await submit(duplicate, 'login', 'Đăng nhập', 401);
    const { code, message } = (await badLogin.json()).error;
    assert.equal(code, 'INVALID_CREDENTIALS');
    await duplicate.locator('form').getByRole('alert').waitFor();
    await duplicate.getByLabel('Email').fill('missing_' + email);
    const missingLogin = await submit(duplicate, 'login', 'Đăng nhập', 401);
    const missing = (await missingLogin.json()).error;
    assert.deepEqual({ code: missing.code, message: missing.message }, { code, message });
    await duplicate.getByLabel('Email').fill(email);
    await duplicate.getByLabel('Mật khẩu', { exact: true }).fill(password);
    // Read the real server response before the form redirects and Chrome
    // discards the unread body. Forward its status, cookies and JSON intact.
    let body;
    await duplicate.route(origin + '/api/v1/auth/login', async route => {
      const response = await route.fetch({ timeout: 10000, maxRedirects: 0 });
      body = await response.text();
      await route.fulfill({ response });
    }, { times: 1 });
    await submit(duplicate, 'login', 'Đăng nhập', 200);
    assert.equal(JSON.parse(body).data.username, username);
    assert.equal(body.includes(password), false);
    assert.equal(/"[^"]*(password|token|secret|hash)[^"]*"\s*:/i.test(body), false);
    await duplicate.waitForURL(origin + '/');
    await duplicate.getByRole('heading', { name: 'Xin chào, Tài khoản kiểm thử' }).waitFor();
    console.log('PASS UI01/UI02: link navigation, password visibility, required validation, signup, both duplicate conflicts, and invalid/valid login.');
    console.log('PASS anonymous profile denial, indistinguishable login errors, and no secrets in login JSON.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
