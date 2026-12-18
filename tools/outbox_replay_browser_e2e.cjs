const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { chromium } = require('playwright');

const [origin, project] = process.argv.slice(2);
if (!/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') ||
    !/^sce2e[0-9a-f]{10}$/.test(project ?? '') || !process.argv.includes('--disposable')) {
  throw new Error('Use the runner’s disposable loopback Compose project.');
}

function compose(...args) {
  return execFileSync('docker', ['compose', '-p', project, '-f', 'compose.yaml', ...args],
    { encoding: 'utf8', timeout: 45000 }).trim();
}

function sql(statement) {
  return compose('exec', '-T', 'postgres', 'psql', '-XqAt', '-v', 'ON_ERROR_STOP=1',
    '-U', 'socialconnect', '-d', 'socialconnect', '-c', statement);
}

function uuid(value) {
  assert.match(value, /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  return value;
}

async function call(context, method, path, status, data) {
  const headers = {};
  if (method !== 'GET') {
    const cookie = (await context.cookies(origin)).find(item => item.name === 'sc_csrf');
    assert.ok(cookie);
    headers.Origin = origin;
    headers['X-CSRF-Token'] = cookie.value;
  }
  const response = await context.request.fetch(origin + '/api/v1' + path, { method, data, headers, timeout: 10000 });
  try {
    assert.equal(response.status(), status, method + ' ' + path);
    return (await response.json()).data;
  } finally {
    await response.dispose();
  }
}

async function signup(context, name) {
  const username = 'replay_' + randomUUID().replaceAll('-', '').slice(0, 12);
  await call(context, 'GET', '/auth/csrf', 200);
  return call(context, 'POST', '/auth/signup', 201, {
    username, email: username + '@example.invalid', displayName: name,
    password: 'disposable-replay-password',
  });
}

async function collect(page) {
  await page.evaluate(() => new Promise((resolve, reject) => {
    window.replayEvents = [];
    const socket = new WebSocket(new URL('/ws', location.href).href.replace(/^http/, 'ws'));
    const timer = setTimeout(() => reject(new Error('WS ready timeout')), 10000);
    socket.addEventListener('error', () => {
      clearTimeout(timer);
      reject(new Error('WS connection failed'));
    }, { once: true });
    socket.addEventListener('message', ({ data }) => {
      const event = JSON.parse(data);
      window.replayEvents.push(event);
      if (event.type === 'ready') {
        clearTimeout(timer);
        resolve();
      }
    });
  }));
}

async function notificationEvent(page, id) {
  const handle = await page.waitForFunction(id => window.replayEvents.find(event =>
    event.type === 'notification.changed' && (!id || event.data.notificationId === id)), id, { timeout: 15000 });
  return handle.jsonValue();
}

async function health(context, route, expected, component) {
  const expiry = Date.now() + 35000;
  while (Date.now() < expiry) {
    try {
      const response = await context.request.get(origin + route, { timeout: 2500 });
      try {
        if (response.status() === expected &&
            (!component || (await response.json()).components.outbox === component)) return;
      } finally {
        await response.dispose();
      }
    } catch {
      // Caddy may return a connection error during backend restart.
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error(route + ' did not reach HTTP ' + expected);
}

async function main() {
  const browser = await chromium.launch();
  const trigger = 'sc_replay_' + randomUUID().replaceAll('-', '');
  let installed = false;
  let stopped = false;
  const drop = () => {
    sql('DROP TRIGGER IF EXISTS ' + trigger + ' ON outbox_events; DROP FUNCTION IF EXISTS ' + trigger + '();');
    installed = false;
  };
  try {
    const receiver = await browser.newContext();
    const sender = await browser.newContext();
    const receiverID = uuid((await signup(receiver, 'Replay receiver')).id);
    await signup(sender, 'Replay sender');
    const page = await receiver.newPage();
    await page.goto(origin + '/notifications');
    await page.getByText('Chưa có thông báo.', { exact: true }).waitFor();
    await collect(page);

    sql('CREATE FUNCTION ' + trigger + '() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ' +
      'RAISE EXCEPTION \'synthetic acknowledgment rollback\'; END $$; CREATE TRIGGER ' + trigger +
      ' BEFORE UPDATE OF delivered_at ON outbox_events FOR EACH ROW WHEN (OLD.recipient_id = \'' +
      receiverID + '\'::uuid AND OLD.kind = \'notification.changed\' AND NEW.delivered_at IS NOT NULL)' +
      ' EXECUTE FUNCTION ' + trigger + '();');
    installed = true;

    await call(sender, 'POST', '/friends/requests/' + receiverID, 201);
    const first = await notificationEvent(page, null);
    const noticeID = uuid(first.data.notificationId);
    const eventID = uuid(first.eventId);
    assert.equal(sql("SELECT count(*) FROM outbox_events WHERE id='" + eventID +
      "' AND delivered_at IS NULL AND payload->>'notificationId'='" + noticeID + "'"), '1');
    await health(receiver, '/readyz', 503, 'unavailable');
    await health(receiver, '/healthz', 200);
    assert.deepEqual((await call(receiver, 'GET', '/notifications', 200)).map(n => n.id), [noticeID]);

    compose('stop', 'backend');
    stopped = true;
    await page.close();
    compose('start', 'backend');
    stopped = false;
    await health(receiver, '/healthz', 200);

    const recovered = await receiver.newPage();
    await recovered.goto(origin + '/notifications');
    await collect(recovered);
    const replay = await notificationEvent(recovered, noticeID);
    assert.equal(replay.eventId, eventID);
    const notice = recovered.getByText('Replay sender đã gửi lời mời kết bạn', { exact: true });
    await notice.waitFor();
    assert.equal(await notice.count(), 1);

    drop();
    await health(receiver, '/readyz', 200);
    assert.equal(sql("SELECT count(*) FROM outbox_events WHERE id='" + eventID +
      "' AND delivered_at IS NOT NULL"), '1');
    assert.deepEqual((await call(receiver, 'GET', '/notifications', 200)).map(n => n.id), [noticeID]);
    await recovered.reload();
    await notice.waitFor();
    assert.equal(await notice.count(), 1);
    console.log('PASS outbox acknowledgment rollback, offline restart, stable event ID, one notification, and backlog recovery');
  } finally {
    try {
      if (stopped) compose('start', 'backend');
      if (installed) drop();
    } finally {
      await browser.close();
    }
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
