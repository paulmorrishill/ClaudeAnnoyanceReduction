'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const readline = require('readline');
const { spawn } = require('child_process');
const { listen, requestOnce, send } = require('../server/lib/ipc');

function socketPath() {
  const id = `${process.pid}-${Math.random().toString(16).slice(2)}`;
  if (process.platform === 'win32') return `\\\\.\\pipe\\chime-test-${id}`;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chime-'));
  return path.join(dir, 'chime.sock');
}

function close(server) {
  return new Promise((resolve) => server.close(() => resolve()));
}

test('listen takes the socket once only; a second listen returns null', async () => {
  const file = socketPath();
  const first = await listen(file, () => ({ ok: true, result: 'first' }));
  assert.ok(first);
  const second = await listen(file, () => ({ ok: true, result: 'second' }));
  assert.equal(second, null);
  assert.deepEqual(await requestOnce(file, { op: 'status' }, 1000), { ok: true, result: 'first' });
  await close(first);
});

test('send answers daemon_not_responding when the daemon does not start', async () => {
  const answer = await send({ socketPath: socketPath() }, { op: 'status' }, { startDaemon: () => {}, retryMs: 300 });
  assert.deepEqual(answer, { ok: false, error: 'daemon_not_responding' });
});

if (process.platform !== 'win32') {
  test('listen replaces a socket file that no daemon owns', async () => {
    const file = socketPath();
    fs.writeFileSync(file, '');
    const server = await listen(file, () => ({ ok: true }));
    assert.ok(server);
    assert.equal((fs.statSync(path.dirname(file)).mode & 0o777).toString(8), '700');
    await close(server);
  });
}

test('the MCP server lists the five tools and sends a tool call to the daemon', async () => {
  const file = socketPath();
  const requests = [];
  const daemon = await listen(file, (line) => {
    requests.push(JSON.parse(line));
    return { ok: true, result: 'status', daemon_pid: 1, queue: [] };
  });

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'mcp.js')], {
    env: { ...process.env, CHIME_SOCKET: file },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = readline.createInterface({ input: child.stdout });
  const answers = new Map();
  const waiters = new Map();
  lines.on('line', (line) => {
    const message = JSON.parse(line);
    if (waiters.has(message.id)) waiters.get(message.id)(message);
    else answers.set(message.id, message);
  });
  const call = (id, method, params) =>
    new Promise((resolve) => {
      waiters.set(id, resolve);
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

  try {
    const init = await call(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.equal(init.result.serverInfo.name, 'chime');
    assert.equal(init.result.protocolVersion, '2025-06-18');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

    const list = await call(2, 'tools/list', {});
    assert.deepEqual(
      list.result.tools.map((t) => t.name),
      ['notify_waiting', 'clear_waiting', 'pause_chime', 'resume_chime', 'chime_status'],
    );

    const status = await call(3, 'tools/call', { name: 'chime_status', arguments: {} });
    assert.equal(status.result.isError, false);
    assert.deepEqual(JSON.parse(status.result.content[0].text), { ok: true, result: 'status', daemon_pid: 1, queue: [] });

    const pause = await call(4, 'tools/call', { name: 'pause_chime', arguments: { minutes: 30 } });
    assert.equal(pause.result.isError, false);
    assert.deepEqual(requests, [{ op: 'status' }, { op: 'pause', minutes: 30 }]);

    const ping = await call(5, 'ping');
    assert.deepEqual(ping.result, {});

    const unknown = await call(6, 'resources/list', {});
    assert.equal(unknown.error.code, -32601);
  } finally {
    child.stdin.end();
    child.kill();
    await close(daemon);
  }
});
