/* Use only with a fresh loopback Compose project. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');

const origin = process.argv[2];
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') && process.argv.includes('--disposable'));

async function signup(page, displayName) {
  const username = 'gc_' + randomBytes(5).toString('hex');
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(displayName);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('browser-group-fixture');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('heading', { name: 'Xin chào, ' + displayName }).waitFor();
  return username;
}

async function connect(a, nameA, b, nameB) {
  await a.goto(origin + '/u/' + nameB);
  await a.getByRole('button', { name: 'Kết bạn', exact: true }).click();
  await a.getByRole('button', { name: 'Hủy lời mời', exact: true }).waitFor();
  await b.goto(origin + '/u/' + nameA);
  await b.getByRole('button', { name: 'Chấp nhận', exact: true }).click();
  await b.getByRole('button', { name: 'Hủy kết bạn', exact: true }).waitFor();
}

async function openMembers(page) {
  const summary = page.getByText('Thành viên nhóm chat', { exact: true });
  await summary.waitFor();
  if (!await summary.evaluate(element => element.parentElement.open)) await summary.click();
}

async function send(page, body) {
  await page.getByLabel('Nội dung tin nhắn').fill(body);
  await page.getByRole('button', { name: 'Gửi', exact: true }).click();
  await page.getByText(body, { exact: true }).waitFor();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const pages = [];
    for (let i = 0; i < 3; i++) pages.push(await (await browser.newContext()).newPage());
    const [a, b, c] = pages;
    const an = await signup(a, 'Nhóm A'), bn = await signup(b, 'Nhóm B'), cn = await signup(c, 'Nhóm C');
    await connect(a, an, b, bn);
    await connect(a, an, c, cn);
    await a.goto(origin + '/messages');
    await a.getByRole('button', { name: 'Tạo nhóm chat', exact: true }).click();
    await a.getByLabel('Tên nhóm chat').fill('Nhóm kiểm thử');
    await a.getByRole('checkbox', { name: 'Nhóm B', exact: true }).check();
    await a.getByRole('checkbox', { name: 'Nhóm C', exact: true }).check();
    await a.getByRole('button', { name: 'Tạo nhóm', exact: true }).click();
    await a.waitForURL('**/messages/*');
    const url = a.url();
    await c.goto(url);
    await c.getByRole('heading', { name: 'Nhóm kiểm thử', exact: true }).waitFor();
    await send(a, 'Tin nhắn trước khi vào lại');
    await c.getByText('Tin nhắn trước khi vào lại', { exact: true }).waitFor();
    await openMembers(a);
    assert.equal(await a.getByRole('button', { name: 'Rời nhóm chat', exact: true }).count(), 0);
    await a.getByRole('button', { name: 'Xóa Nhóm C khỏi nhóm chat', exact: true }).click();
    await c.getByRole('heading', { name: 'Nhóm kiểm thử', exact: true }).waitFor({ state: 'hidden' });
    await a.getByRole('button', { name: 'Thêm thành viên', exact: true }).click();
    await a.getByRole('radio', { name: 'Nhóm C', exact: true }).check();
    await a.getByRole('button', { name: 'Lưu thành viên', exact: true }).click();
    await c.getByRole('heading', { name: 'Nhóm kiểm thử', exact: true }).waitFor();
    assert.equal(await c.getByText('Tin nhắn trước khi vào lại', { exact: true }).count(), 0);
    await send(a, 'Tin nhắn sau khi vào lại');
    await c.getByText('Tin nhắn sau khi vào lại', { exact: true }).waitFor();
    await openMembers(a);
    await a.getByRole('button', { name: 'Nâng quyền Nhóm B', exact: true }).click();
    await b.goto(url);
    await openMembers(b);
    await b.getByText('Nhóm B · Quản trị viên', { exact: true }).waitFor();
    await openMembers(a);
    await a.getByRole('button', { name: 'Rời nhóm chat', exact: true }).click();
    await a.waitForURL('**/messages');
    console.log('PASS group creation, last-admin UI, promote, remove/restore, join boundary and leave in three contexts');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
