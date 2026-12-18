const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');

const origin = process.argv[2];
assert.ok(/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') && process.argv.includes('--disposable'));

async function signup(page, label) {
  const username = 'grp_' + randomBytes(5).toString('hex');
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(label);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('group-ui-fixture-password');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('heading', { name: 'Xin chào, ' + label }).waitFor();
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const owner = await (await browser.newContext()).newPage();
    const peer = await (await browser.newContext({ viewport: { width: 390, height: 844 } })).newPage();
    for (const page of [owner, peer]) page.setDefaultTimeout(15000);
    await signup(owner, 'Chủ nhóm');
    await signup(peer, 'Bạn tham gia');
    await owner.getByRole('link', { name: 'Nhóm', exact: true }).click();
    await owner.getByText('Tạo nhóm', { exact: true }).click();
    const slug = 'group-' + randomBytes(5).toString('hex');
    await owner.getByLabel('Tên nhóm').fill('Nhóm riêng thử nghiệm');
    await owner.getByLabel('Mã nhóm').fill(slug);
    await owner.getByLabel('Quyền riêng tư').selectOption('private');
    await owner.getByRole('button', { name: 'Lưu nhóm' }).click();
    await owner.waitForURL('**/groups/*');
    const url = owner.url();
    await owner.goto(origin + '/groups');
    await owner.getByRole('link', { name: 'Nhóm riêng thử nghiệm' }).waitFor();
    await Promise.all([
      owner.waitForResponse(r => r.url() === origin + '/api/v1/groups?mine=true' && r.ok()),
      owner.getByRole('button', { name: 'Nhóm của tôi' }).click(),
    ]);
    await owner.getByRole('link', { name: 'Nhóm riêng thử nghiệm' }).click();
    await owner.waitForURL(url);
    console.log('PASS UI30 group creation, discovery, membership directory and navigation');
    await owner.getByLabel('Nội dung bài viết nhóm').fill('Nội dung nhóm chỉ dành cho thành viên');
    await owner.getByRole('button', { name: 'Đăng vào nhóm' }).click();
    await owner.getByText('Nội dung nhóm chỉ dành cho thành viên', { exact: true }).waitFor();
    await peer.goto(url);
    await peer.getByText('Chỉ thành viên được xem bài viết trong nhóm riêng tư.').waitFor();
    assert.equal(await peer.getByRole('region', { name: 'Thành viên nhóm' }).count(), 0);
    assert.equal(await peer.getByLabel('Nội dung bài viết nhóm').count(), 0);
    await peer.getByRole('button', { name: 'Yêu cầu tham gia' }).click();
    await peer.getByRole('button', { name: 'Hủy yêu cầu' }).click();
    await peer.getByRole('button', { name: 'Yêu cầu tham gia' }).click();
    await peer.getByText('Đang chờ quản trị viên duyệt.').waitFor();
    const management = owner.getByRole('region', { name: 'Quản trị nhóm', exact: true });
    await management.getByRole('button', { name: 'Yêu cầu tham gia', exact: true }).click();
    await management.getByRole('button', { name: 'Duyệt', exact: true }).click();
    await peer.getByText('Nội dung nhóm chỉ dành cho thành viên', { exact: true }).waitFor();
    await peer.getByRole('region', { name: 'Thành viên nhóm' }).waitFor();
    await management.getByRole('button', { name: 'Kiểm duyệt bài viết', exact: true }).click();
    await management.getByRole('button', { name: 'Ẩn bài viết', exact: true }).click();
    await peer.getByText('Nội dung nhóm chỉ dành cho thành viên', { exact: true }).waitFor({ state: 'hidden' });
    await management.getByRole('button', { name: 'Kiểm duyệt bài viết', exact: true }).click();
    await management.getByRole('button', { name: 'Khôi phục bài viết', exact: true }).click();
    await peer.getByText('Nội dung nhóm chỉ dành cho thành viên', { exact: true }).waitFor();
    await peer.getByRole('button', { name: 'Rời nhóm', exact: true }).click();
    await peer.getByText('Chỉ thành viên được xem bài viết trong nhóm riêng tư.').waitFor();
    assert.equal(await peer.getByText('Nội dung nhóm chỉ dành cho thành viên', { exact: true }).count(), 0);
    assert.equal(await peer.getByLabel('Nội dung bài viết nhóm').count(), 0);
    await owner.goto(origin + '/groups');
    await owner.getByText('Tạo nhóm', { exact: true }).click();
    await owner.getByLabel('Tên nhóm').fill('Nhóm công khai');
    await owner.getByLabel('Mã nhóm').fill('public-' + slug);
    await owner.getByLabel('Quyền riêng tư').selectOption('public');
    await owner.getByRole('button', { name: 'Lưu nhóm' }).click();
    await owner.waitForURL('**/groups/*');
    await peer.goto(owner.url());
    await peer.getByRole('button', { name: 'Tham gia nhóm' }).waitFor();
    await peer.getByRole('region', { name: 'Bài viết nhóm' }).waitFor();
    assert.equal(await peer.getByLabel('Nội dung bài viết nhóm').count(), 0);
    await peer.getByRole('button', { name: 'Tham gia nhóm' }).click();
    await peer.getByLabel('Nội dung bài viết nhóm').waitFor();
    await peer.getByRole('button', { name: 'Rời nhóm' }).click();
    await peer.getByRole('button', { name: 'Tham gia nhóm' }).waitFor();
    assert.equal(await peer.getByLabel('Nội dung bài viết nhóm').count(), 0);
    console.log('PASS UI31/UI32 public join and read-only access, private request and revoked composer');
    console.log('PASS group creation, private request/cancel, approved access, posts, member list and leave revocation');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
