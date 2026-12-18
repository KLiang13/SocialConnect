const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const { chromium } = require('playwright');
const [origin, project] = process.argv.slice(2);
assert.ok(/^http:\/\/localhost:[0-9]+$/.test(origin ?? '') && /^screport[0-9a-f]{10}$/.test(project ?? '')
  && process.argv.includes('--disposable'));

async function signup(page, label) {
  const username = 'rep_' + randomBytes(5).toString('hex');
  await page.goto(origin + '/register');
  await page.getByLabel('Tên hiển thị').fill(label);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('report-fixture-password');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('heading', { name: 'Xin chào, ' + label }).waitFor();
  return username;
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const [admin, actor, reporter] = await Promise.all(Array.from({ length: 3 }, async () => (await browser.newContext()).newPage()));
    for (const page of [admin, actor, reporter]) page.setDefaultTimeout(15000);
    const adminName = await signup(admin, 'Kiểm duyệt thử nghiệm');
    await signup(actor, 'Tác giả thử nghiệm');
    await signup(reporter, 'Người báo cáo thử nghiệm');
    execFileSync('docker', ['compose', '-p', project, 'exec', '-T', 'postgres', 'psql', '-X', '-U', 'socialconnect',
      '-d', 'socialconnect', '-v', 'ON_ERROR_STOP=1', '-v', 'fixture=' + adminName], {
      input: "UPDATE users SET role='admin' WHERE username=:'fixture';" + String.fromCharCode(10), stdio: ['pipe', 'pipe', 'pipe'],
    });
    await actor.goto(origin + '/posts/new');
    await actor.getByLabel('Nội dung', { exact: true }).fill('Nội dung bằng chứng thử nghiệm');
    await actor.getByLabel('Đối tượng xem').selectOption('public');
    await actor.getByRole('button', { name: 'Đăng bài', exact: true }).click();
    await actor.waitForURL(/\/posts\/[0-9a-f-]+$/);
    const post = actor.url();
    await reporter.goto(post);
    await reporter.getByRole('button', { name: 'Báo cáo bài viết', exact: true }).click();
    await reporter.getByLabel('Lý do báo cáo').selectOption('spam');
    await reporter.getByRole('button', { name: 'Gửi báo cáo', exact: true }).click();
    await reporter.getByRole('link', { name: 'Xem báo cáo của tôi' }).click();
    await reporter.getByText('Đang chờ', { exact: true }).waitFor();
    assert.equal(await reporter.getByText('Nội dung bằng chứng thử nghiệm', { exact: true }).count(), 0);
    await reporter.goto(origin + '/admin/reports');
    await reporter.getByRole('alert').waitFor();
    assert.equal(await reporter.getByRole('listitem').count(), 0);
    await admin.goto(origin + '/admin/reports');
    const filter = admin.getByLabel('Trạng thái báo cáo');
    await filter.selectOption('resolved');
    await admin.getByText('Không có báo cáo.').waitFor();
    await filter.selectOption('dismissed');
    await admin.getByText('Không có báo cáo.').waitFor();
    await filter.selectOption('open');
    await admin.getByRole('link', { name: 'Bài viết · Thư rác', exact: true }).click();
    const detail = admin.url();
    await admin.getByRole('region', { name: 'Bằng chứng' }).getByText('Nội dung bằng chứng thử nghiệm').waitFor();
    await reporter.goto(detail);
    await reporter.getByRole('main').getByRole('alert').waitFor();
    assert.equal(await reporter.getByRole('region', { name: 'Bằng chứng' }).count(), 0);
    console.log('PASS UI39/UI40 private reporter status, queue filters, detail and non-admin denial');
    await admin.getByRole('button', { name: 'Ẩn nội dung', exact: true }).click();
    await admin.getByLabel('Lý do xử lý').fill('Ẩn nội dung kiểm thử');
    await admin.getByRole('button', { name: 'Xác nhận ẩn nội dung', exact: true }).click();
    await admin.getByText('Trạng thái hiện tại: Đã ẩn', { exact: true }).waitFor();
    await reporter.goto(post);
    await reporter.getByRole('main').getByRole('alert').waitFor();
    await admin.getByRole('button', { name: 'Khôi phục', exact: true }).click();
    await admin.getByLabel('Lý do xử lý').fill('Khôi phục nội dung kiểm thử');
    await admin.getByRole('button', { name: 'Xác nhận khôi phục', exact: true }).click();
    await admin.getByRole('region', { name: 'Lịch sử xử lý' }).getByText('Khôi phục nội dung kiểm thử').waitFor();
    await reporter.goto(post);
    await reporter.getByText('Nội dung bằng chứng thử nghiệm', { exact: true }).waitFor();
    console.log('PASS report creation, reporter privacy, admin evidence scope, hide/restore and audit in three contexts');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
