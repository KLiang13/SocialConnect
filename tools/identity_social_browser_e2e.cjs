/* Run with Playwright available to Node and a fresh loopback Compose stack. */
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const origin = process.argv[2];
if (!/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') || !process.argv.includes('--disposable')) {
  throw new Error('Pass a disposable loopback origin and --disposable.');
}

async function signup(page, name) {
  await page.goto(origin + '/register');
  const username = 'br_' + randomBytes(5).toString('hex');
  await page.getByLabel('Tên hiển thị').fill(name);
  await page.getByLabel('Tên người dùng').fill(username);
  await page.getByLabel('Email').fill(username + '@example.invalid');
  await page.getByLabel('Mật khẩu', { exact: true }).fill('browser-fixture-password');
  await page.getByRole('button', { name: 'Tạo tài khoản', exact: true }).click();
  await page.getByRole('heading', { name: 'Xin chào, ' + name }).waitFor();
  return username;
}

const button = (page, name) => page.getByRole('button', { name, exact: true });

async function requests(a, b, aName, bName) {
  const ask = async () => {
    await b.goto(origin + '/u/' + aName);
    await button(b, 'Kết bạn').click();
    await button(b, 'Hủy lời mời').waitFor();
  };
  await ask();
  await button(b, 'Hủy lời mời').click();
  await button(b, 'Kết bạn').waitFor();
  await ask();
  await a.goto(origin + '/u/' + bName);
  await button(a, 'Từ chối').click();
  await button(a, 'Kết bạn').waitFor();
  await ask();
  await a.goto(origin + '/u/' + bName);
  await button(a, 'Chấp nhận').click();
  await button(a, 'Hủy kết bạn').waitFor();
  await b.reload();
  await button(b, 'Hủy kết bạn').click();
  await button(b, 'Kết bạn').waitFor();
  await a.reload();
  await button(a, 'Kết bạn').waitFor();
  console.log('PASS UI08 send, cancel, decline, accept and unfriend through both profiles');
}

async function reactions(page, postURL) {
  const picker = page.getByLabel('Cảm xúc', { exact: true }).first();
  const post = origin + '/api/v1' + new URL(postURL).pathname;
  for (const kind of ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry', '']) {
    const [write] = await Promise.all([
      page.waitForResponse(r => r.url() === post + '/reaction' &&
        r.request().method() === (kind ? 'PUT' : 'DELETE')),
      kind === 'like' ? picker.press('ArrowDown') : picker.selectOption(kind),
    ]);
    assert.ok(write.ok());
    if (kind) {
      await picker.locator('option[value="' + kind + '"]').filter({ hasText: '(1)' }).waitFor({ state: 'attached' });
    } else {
      await picker.locator('option').filter({ hasText: 'Chọn cảm xúc' }).waitFor({ state: 'attached' });
    }
    const { data } = await (await page.request.get(post)).json();
    assert.equal(data.myReaction, kind || null);
    assert.equal(Object.values(data.reactionCounts).reduce((a, b) => a + b, 0), kind ? 1 : 0);
  }
  await picker.tap();
  await page.keyboard.press('Escape');
  await picker.selectOption('love');
  await picker.locator('option[value="love"]').filter({ hasText: '(1)' }).waitFor({ state: 'attached' });
  console.log('PASS keyboard selection, all seven post reactions, switch, clear and touch picker');
}

(async () => {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined, args: ['--no-sandbox'] });
  try {
    const alpha = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const beta = await browser.newContext({ viewport: { width: 1280, height: 900 }, hasTouch: true });
    for (const context of [alpha, beta]) context.setDefaultTimeout(15000);
    const a = await alpha.newPage();
    const b = await beta.newPage();
    const aName = await signup(a, 'Bạn A');
    const bName = await signup(b, 'Bạn B');
    await a.getByRole('link', { name: 'Cài đặt' }).click();
    await a.getByLabel('Giới thiệu').fill('Giới thiệu thử nghiệm');
    await a.getByRole('button', { name: 'Lưu hồ sơ' }).click();
    await a.getByText('Đã lưu hồ sơ.').waitFor();
    await requests(a, b, aName, bName);
    await a.goto(origin + '/notifications');
    await a.getByText('Chưa có thông báo.').waitFor();
    await a.evaluate(async () => {
      const url = new URL('/ws', location.href);
      url.protocol = 'ws:';
      window.scTestEvents = [];
      const socket = new WebSocket(url);
      await new Promise((resolve, reject) => {
        socket.onerror = reject;
        socket.onmessage = msg => {
          const envelope = JSON.parse(msg.data);
          window.scTestEvents.push(envelope.type);
          if (envelope.type === 'ready') resolve();
        };
      });
    });
    await b.goto(origin + '/u/' + aName);
    await b.getByText('Giới thiệu thử nghiệm').waitFor();
    await b.getByRole('button', { name: 'Kết bạn', exact: true }).click();
    await b.getByRole('button', { name: 'Hủy lời mời', exact: true }).waitFor();
    await a.waitForFunction(() => window.scTestEvents.includes('notification.changed'));
    await a.getByText('Bạn B đã gửi lời mời kết bạn').waitFor();
    await a.getByRole('heading', { name: 'Thông báo (1 chưa đọc)' }).waitFor();
    await a.getByRole('button', { name: 'Đánh dấu đã đọc', exact: true }).click();
    await a.getByRole('heading', { name: 'Thông báo', exact: true }).waitFor();
    await a.getByRole('button', { name: 'Chưa đọc', exact: true }).click();
    await a.getByText('Chưa có thông báo.').waitFor();
    await button(a, 'Tất cả').click();
    await a.getByRole('link', { name: 'Bạn B đã gửi lời mời kết bạn' }).click();
    await a.waitForURL(origin + '/friends');
    await a.getByRole('button', { name: 'Lời mời đến', exact: true }).click();
    await a.getByRole('button', { name: 'Chấp nhận' }).click();
    await a.getByText('Danh sách trống.').waitFor();
    await b.reload();
    await b.getByRole('button', { name: 'Hủy kết bạn' }).waitFor();
    await b.getByRole('button', { name: 'Nhắn tin', exact: true }).click();
    await b.waitForURL('**/messages/*');
    const thread = b.url();
    await a.goto(origin + '/messages');
    await a.getByRole('button', { name: 'Tin nhắn mới', exact: true }).click();
    await a.getByRole('region', { name: 'Chọn bạn bè' }).getByRole('button', { name: 'Bạn B', exact: true }).click();
    await a.getByLabel('Nội dung tin nhắn').waitFor();
    assert.equal(a.url(), thread);
    await a.getByText('Bạn B đang online', { exact: true }).waitFor();
    await b.getByLabel('Nội dung tin nhắn').fill('Tin nhắn thử nghiệm');
    await a.getByText('Bạn B đang nhập…', { exact: true }).waitFor();
    await b.getByRole('button', { name: 'Gửi', exact: true }).click();
    const message = a.getByRole('listitem').filter({ hasText: 'Tin nhắn thử nghiệm' });
    await message.waitFor();
    await a.getByText('Bạn B đang nhập…', { exact: true }).waitFor({ state: 'hidden', timeout: 6500 });
    await message.getByRole('button', { name: 'Trả lời' }).click();
    await a.getByLabel('Nội dung tin nhắn').fill('Phản hồi thử nghiệm');
    await a.getByRole('button', { name: 'Gửi', exact: true }).click();
    await b.getByText('Phản hồi thử nghiệm', { exact: true }).waitFor();
    const dir = process.env.SOCIALCONNECT_SCREENSHOTS || join(__dirname, '..', 'artifacts', 'verification', 'p5b-browser');
    mkdirSync(dir, { recursive: true });
    await a.screenshot({ path: join(dir, 'chat-mobile.png') });
    await b.screenshot({ path: join(dir, 'chat-desktop.png') });
    await b.goto(origin + '/u/' + aName);
    await b.getByRole('button', { name: 'Chặn', exact: true }).click();
    await b.waitForURL('**/friends');
    await a.getByRole('heading', { name: 'Bạn B', exact: true }).waitFor({ state: 'hidden' });
    await a.getByText('Bạn B đang online', { exact: true }).waitFor({ state: 'hidden' });
    console.log('PASS direct messaging, reply, online/typing signals and access removal across two contexts');
    await b.getByRole('button', { name: 'Đã chặn', exact: true }).click();
    await b.getByRole('button', { name: 'Bỏ chặn' }).waitFor();
    const gone = await a.request.get(origin + '/api/v1/users/lookup?username=' + aName);
    assert.equal(gone.status(), 200); // The blocker has no effect on self view.
    const hidden = await b.request.get(origin + '/api/v1/users/lookup?username=' + aName);
    assert.equal(hidden.status(), 404);
    await b.getByRole('button', { name: 'Bỏ chặn' }).click();
    await b.getByText('Danh sách trống.').waitFor();
    await b.goto(origin + '/u/' + aName);
    await b.getByRole('button', { name: 'Kết bạn', exact: true }).waitFor();
    await a.goto(origin + '/posts/new');
    await a.getByLabel('Nội dung').fill('Bài thử từ trình duyệt');
    await a.getByLabel('Đối tượng xem').selectOption('public');
    await a.getByRole('button', { name: 'Đăng bài', exact: true }).click();
    await a.waitForURL(/\/posts\/[0-9a-f-]+$/);
    const postURL = a.url();
    await b.goto(postURL);
    await b.getByText('Bài thử từ trình duyệt').waitFor();
    await b.getByLabel('Nội dung bình luận', { exact: true }).fill('Bình luận từ Chromium');
    await b.getByRole('button', { name: 'Gửi', exact: true }).click();
    await b.getByText('Bình luận từ Chromium').waitFor();
    await reactions(b, postURL);
    await b.getByRole('button', { name: 'Chia sẻ', exact: true }).click();
    await b.getByLabel('Chú thích').fill('Bài chia sẻ từ Chromium');
    await b.getByLabel('Đối tượng xem bài chia sẻ').selectOption('public');
    await b.getByRole('button', { name: 'Đăng bài chia sẻ' }).click();
    await b.getByText('Bài chia sẻ từ Chromium').waitFor();
    await b.goto(postURL);
    await b.getByRole('button', { name: 'Lưu bài viết' }).click();
    await b.getByRole('button', { name: 'Bỏ lưu' }).waitFor();
    await button(b, 'Bỏ lưu').click();
    await button(b, 'Lưu bài viết').waitFor();
    assert.equal((await (await b.request.get(origin + '/api/v1/saved')).json()).data.length, 0);
    await button(b, 'Lưu bài viết').click();
    await button(b, 'Bỏ lưu').waitFor();
    await b.goto(origin + '/saved');
    await b.getByText('Bài thử từ trình duyệt').waitFor();
    await a.goto(origin + '/notifications');
    await a.getByRole('heading', { name: /Thông báo \([1-9]\d* chưa đọc\)/ }).waitFor();
    await button(a, 'Đánh dấu đã đọc tất cả').click();
    await a.getByRole('heading', { name: 'Thông báo', exact: true }).waitFor();
    await a.reload();
    await button(a, 'Chưa đọc').click();
    await a.getByText('Chưa có thông báo.').waitFor();
    assert.equal((await (await a.request.get(origin + '/api/v1/notifications/unread-count')).json()).data.count, 0);
    console.log('PASS UI21 unread count, filter, mark one, navigate, mark all and reload');
    await a.goto(postURL);
    await a.getByRole('button', { name: 'Chỉnh sửa' }).click();
    await a.getByLabel('Đối tượng xem').selectOption('only_me');
    await a.getByRole('button', { name: 'Lưu thay đổi' }).click();
    await a.getByRole('button', { name: 'Chỉnh sửa' }).waitFor();
    await b.reload();
    await b.getByText('Chưa có bài viết đã lưu.').waitFor();
    console.log('PASS UI17 save, unsave, saved list and restricted source removal');
    await a.goto(origin + '/');
    await a.getByRole('button', { name: 'Mới nhất' }).click();
    await a.getByText('Bài thử từ trình duyệt').waitFor();
    await b.goto(origin + '/search');
    await b.getByLabel('Từ khóa').fill('Bài thử từ trình duyệt');
    await b.getByLabel('Loại kết quả').selectOption('post');
    await b.getByRole('button', { name: 'Tìm kiếm', exact: true }).click();
    await b.getByText('Không tìm thấy kết quả.').waitFor();
    console.log('PASS: browser identity, social graph, comments, reactions, share, live inbox, feed and private search.');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
