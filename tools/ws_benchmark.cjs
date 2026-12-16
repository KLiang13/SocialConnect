const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { performance } = require('node:perf_hooks');
const { chromium } = require('playwright');

const origin = process.argv[2];
if (!/^http:\/\/(localhost|127\.0\.0\.1):[0-9]+$/.test(origin ?? '') ||
    !process.argv.includes('--disposable')) {
  throw new Error('Pass a disposable loopback origin and --disposable.');
}

async function call(context, method, path, expected, data) {
  const headers = {};
  if (method !== 'GET') {
    const cookies = await context.cookies(origin);
    const csrf = cookies.find(cookie => cookie.name === 'sc_csrf');
    assert.ok(csrf, 'Missing CSRF cookie');
    headers.Origin = origin;
    headers['X-CSRF-Token'] = csrf.value;
  }
  const response = await context.request.fetch(origin + '/api/v1' + path, {
    method, data, headers, timeout: 10_000,
  });
  try {
    assert.equal(response.status(), expected, method + ' ' + path);
    return expected === 204 ? undefined : (await response.json()).data;
  } finally {
    await response.dispose();
  }
}

async function signup(context) {
  const username = 'bench_' + randomBytes(5).toString('hex');
  await call(context, 'GET', '/auth/csrf', 200);
  return call(context, 'POST', '/auth/signup', 201, {
    username, email: username + '@example.invalid', displayName: 'Benchmark fixture',
    password: 'disposable-benchmark-password',
  });
}

async function receiverSocket(context) {
  const page = await context.newPage();
  await page.goto(origin + '/healthz');
  const [socket] = await Promise.all([
    page.waitForEvent('websocket', { timeout: 10_000 }),
    page.evaluate(() => new Promise((resolve, reject) => {
      const endpoint = new URL('/ws', location.href);
      endpoint.protocol = 'ws:';
      const ws = new WebSocket(endpoint);
      const timeout = setTimeout(() => reject(new Error('WebSocket ready timed out')), 10_000);
      ws.addEventListener('error', () => {
        clearTimeout(timeout);
        reject(new Error('WebSocket connection failed'));
      }, { once: true });
      ws.addEventListener('message', event => {
        if (JSON.parse(event.data).type === 'ready') {
          clearTimeout(timeout);
          resolve();
        }
      });
    })),
  ]);
  return socket;
}

async function measure(sender, socket, conversationId, sequence) {
  let received;
  const seq = String(sequence);
  const started = performance.now();
  const event = socket.waitForEvent('framereceived', {
    timeout: 10_000,
    predicate: ({ payload }) => {
      const frame = JSON.parse(payload.toString());
      if (frame.type !== 'message.created' || frame.data?.conversationId !== conversationId ||
          frame.data?.seq !== seq) return false;
      received = performance.now();
      return true;
    },
  });
  const [message] = await Promise.all([
    call(sender, 'POST', '/conversations/' + conversationId + '/messages', 201, {
      clientMessageId: randomUUID(), body: 'WebSocket benchmark sample ' + seq,
    }),
    event,
  ]);
  assert.equal(message.seq, seq, 'Send result must match the received sequence');
  return received - started;
}

async function main() {
  const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_BROWSER_CHANNEL || undefined });
  try {
    const sender = await browser.newContext();
    const receiver = await browser.newContext();
    const [alice, bob] = await Promise.all([signup(sender), signup(receiver)]);
    await call(sender, 'POST', '/friends/requests/' + bob.id, 201);
    await call(receiver, 'PUT', '/friends/' + alice.id, 200);
    const conversation = await call(sender, 'POST', '/conversations/direct', 201, { peerId: bob.id });
    const socket = await receiverSocket(receiver);
    const warmup = 3;
    const count = 30;
    const samples = [];
    for (let sequence = 1; sequence <= warmup + count; sequence++) {
      const elapsed = await measure(sender, socket, conversation.id, sequence);
      if (sequence > warmup) samples.push(elapsed);
    }
    samples.sort((left, right) => left - right);
    const p95 = samples[Math.ceil(samples.length * 0.95) - 1];
    console.log(JSON.stringify({
      benchmark: 'websocket_message_created', samples: samples.length, warmup,
      p95Ms: Math.round(p95), maxMs: Math.round(samples.at(-1)), limitMs: 2000,
    }));
    assert.ok(p95 <= 2000, 'WebSocket delivery p95 exceeded 2000 ms');
  } finally {
    await browser.close();
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
