const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const origin = process.argv[2];
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') && process.argv.includes('--disposable'));

async function signup(page, label) {
  const username = 'page_' + randomBytes(5).toString('hex');
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(label);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('page-fixture-password');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('heading', { name: 'Xin chào, ' + label }).waitFor();
  return username;
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const a = await (await browser.newContext()).newPage();
    const b = await (await browser.newContext()).newPage();
    await signup(a, 'Chủ Trang');
    const editor = await signup(b, 'Biên tập thử nghiệm');
    await a.getByRole('link', { name: 'Trang', exact: true }).click();
    await a.getByText('Tạo Trang', { exact: true }).click();
    await a.getByLabel('Tên Trang').fill('Trang công khai kiểm thử');
    await a.getByLabel('Mã Trang').fill('page-' + randomBytes(5).toString('hex'));
    await a.getByRole('button', { name: 'Lưu Trang', exact: true }).click();
    await a.waitForURL('**/pages/*');
    const pageURL = a.url();
    for (const page of [a, b]) page.setDefaultTimeout(15000);
    await a.goto(origin + '/pages');
    await a.getByRole('link', { name: 'Trang công khai kiểm thử' }).waitFor();
    await Promise.all([
      a.waitForResponse(r => r.url() === origin + '/api/v1/pages?mine=true' && r.ok()),
      a.getByRole('button', { name: 'Trang của tôi' }).click(),
    ]);
    await a.getByRole('link', { name: 'Trang công khai kiểm thử' }).click();
    await a.waitForURL(pageURL);
    await b.goto(origin + '/pages');
    await b.getByRole('button', { name: 'Trang của tôi' }).click();
    await b.getByText('Không có Trang.').waitFor();
    await b.getByRole('button', { name: 'Khám phá' }).click();
    await b.getByRole('link', { name: 'Trang công khai kiểm thử' }).click();
    await b.waitForURL(pageURL);
    console.log('PASS UI35 Page creation, discovery, owner and outsider directories');
    await b.getByRole('button', { name: 'Theo dõi Trang', exact: true }).click();
    await b.getByRole('button', { name: 'Bỏ theo dõi Trang', exact: true }).waitFor();
    assert.equal(await b.getByRole('button', { name: 'Đăng với tư cách Trang' }).count(), 0);
    await a.getByText('Quản lý thành viên Trang', { exact: true }).click();
    await a.getByLabel('Tên người dùng', { exact: true }).fill(editor);
    await a.getByRole('button', { name: 'Thêm vào Trang', exact: true }).click();
    await b.getByLabel('Nội dung bài viết Trang').fill('Bài viết dưới tên Trang');
    await b.getByRole('button', { name: 'Đăng với tư cách Trang', exact: true }).click();
    await b.getByText('Bài viết dưới tên Trang', { exact: true }).waitFor();
    await a.getByText('Bài viết dưới tên Trang', { exact: true }).waitFor();
    const article = a.getByRole('article').filter({ hasText: 'Bài viết dưới tên Trang' });
    await article.getByRole('heading', { name: 'Trang công khai kiểm thử', exact: true }).waitFor();
    assert.equal(await article.getByText('Biên tập thử nghiệm', { exact: true }).count(), 0);
    await b.getByRole('link', { name: 'Xem bài viết', exact: true }).click();
    await b.getByRole('button', { name: 'Chỉnh sửa', exact: true }).click();
    await b.getByLabel('Nội dung', { exact: true }).fill('Bài viết Trang đã sửa');
    await b.getByRole('button', { name: 'Lưu thay đổi', exact: true }).click();
    await b.getByText('Bài viết Trang đã sửa', { exact: true }).waitFor();
    const members = a.getByText('Quản lý thành viên Trang', { exact: true });
    if (!await members.evaluate(node => node.parentElement.open)) await members.click();
    await a.getByRole('button', { name: 'Gỡ khỏi Trang', exact: true }).click();
    await b.getByRole('button', { name: 'Chỉnh sửa', exact: true }).waitFor({ state: 'hidden' });
    await b.getByText('Bài viết Trang đã sửa', { exact: true }).waitFor();
    await b.goto(pageURL);
    await b.getByRole('button', { name: 'Bỏ theo dõi Trang', exact: true }).waitFor();
    assert.equal(await b.getByRole('button', { name: 'Đăng với tư cách Trang' }).count(), 0);
    await b.getByRole('button', { name: 'Bỏ theo dõi Trang', exact: true }).click();
    await b.getByRole('button', { name: 'Theo dõi Trang', exact: true }).waitFor();
    console.log('PASS Page creation, follow/unfollow, editor publishing and editing as Page, actor privacy, and live role revocation');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
