import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { digest, migrate } from './db.mjs';
import { createApp } from './server.mjs';

async function freePort() {
  const socket = createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise((resolve) => socket.close(resolve));
  return port;
}

test('paired Android client and Bixby share the PostgreSQL journal', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'sobok-pg-'));
  const port = await freePort();
  const password = 'test-postgres-password';
  const cluster = new EmbeddedPostgres({
    databaseDir: join(folder, 'data'), user: 'postgres', password, port, autoRehydrateSymlinks: true,
    onLog: () => {}, onError: (message) => t.diagnostic(String(message)),
  });
  let running = false;
  let db;
  let app;
  t.after(async () => {
    if (app?.listening) await new Promise((resolve) => app.close(resolve));
    if (db) await db.end();
    if (running) await cluster.stop();
    await rm(folder, { recursive: true, force: true });
  });
  await cluster.initialise();
  await cluster.start();
  running = true;

  db = new pg.Pool({ host: '127.0.0.1', port, user: 'postgres', password, database: 'postgres' });
  db.on('error', () => {}); // The final check deliberately stops PostgreSQL.
  const voiceKey = 'test-bixby-api-key-with-at-least-32-bytes';
  app = createApp(db, voiceKey);
  await migrate(db);
  await migrate(db);
  app.listen(0, '127.0.0.1');
  await once(app, 'listening');

  const base = `http://127.0.0.1:${app.address().port}`;
  async function request(path, { method = 'GET', token, body } = {}) {
    const response = await fetch(base + path, {
      method,
      headers: { ...(token && { Authorization: `Bearer ${token}` }), ...(body && { 'Content-Type': 'application/json' }) },
      ...(body && { body: JSON.stringify(body) }),
    });
    return { status: response.status, data: await response.json() };
  }
  const voice = (body, token = voiceKey) => request('/v1/voice', { method: 'POST', token, body });

  assert.equal((await request('/health')).status, 200);
  assert.equal((await request('/v1/timeline?date=2026-12-01')).status, 401);
  assert.equal((await voice({ action: 'feed', amount: 100 }, 'wrong')).status, 401);
  assert.equal((await voice({ action: 'invalid' })).status, 400);

  const { stdout } = await promisify(execFile)(process.execPath, [new URL('./pair.mjs', import.meta.url).pathname], {
    env: { ...process.env, DATABASE_URL: `postgresql://postgres:${password}@127.0.0.1:${port}/postgres` },
  });
  const code = stdout.trim().match(/[a-f0-9]{20}$/)?.[0];
  assert.ok(code);
  const expired = '2cd24a843ba61cb880a5';
  await db.query("INSERT INTO pairing_codes VALUES ($1, now() - interval '1 minute')", [digest(expired)]);
  const pair = (code) => request('/v1/pair', { method: 'POST', body: { code } });
  assert.equal((await pair(expired)).status, 401);
  const claims = await Promise.all([pair(code.toUpperCase()), pair(code)]);
  assert.deepEqual(claims.map((claim) => claim.status).sort(), [200, 401]);
  const { token } = claims.find((claim) => claim.status === 200).data;
  assert.equal((await voice({ action: 'feed', amount: 100 }, token)).status, 401);

  const koreaToday = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10);
  const timeline = (date = koreaToday) => request(`/v1/timeline?date=${date}`, { token });
  assert.equal((await timeline('2026-02-31')).status, 400);
  assert.deepEqual((await timeline()).data.entries, []);
  assert.match((await voice({ action: 'feed' })).data.reply, /몇 밀리리터/);
  assert.deepEqual((await timeline()).data.entries, []);

  const feed = { action: 'feed', amount: 100, requestId: 'voice-feed-1' };
  const saves = await Promise.all([voice(feed), voice(feed)]);
  assert.deepEqual(saves, Array(2).fill({ status: 200, data: { reply: '분유 100밀리리터 기록했어요.' } }));
  assert.equal((await voice({ ...feed, amount: 120 })).status, 409);
  const journal = (await timeline()).data;
  assert.equal(journal.feedMl, 100);
  assert.equal(journal.entries[0].source, 'bixby');
  assert.ok(Math.abs(Date.now() - Date.parse(journal.entries[0].startedAt)) < 10000);

  assert.match((await voice({ action: 'nap_end' })).data.reply, /없어요/);
  const naps = await Promise.all([voice({ action: 'nap_start' }), voice({ action: 'nap_start' })]);
  assert.deepEqual(naps.map((nap) => nap.data.reply).sort(), ['낮잠 시작을 기록했어요.', '이미 낮잠을 기록 중이에요.']);
  const active = (await timeline()).data.entries.find((entry) => entry.kind === 'nap');
  assert.equal(active.endedAt, null);
  await db.query("UPDATE entries SET started_at = now() - interval '35 minutes' WHERE id = $1", [active.id]);
  assert.match((await voice({ action: 'nap_end' })).data.reply, /35분 잤어요/);
  assert.match((await voice({ action: 'nap_end' })).data.reply, /없어요/);

  const add = await request('/v1/entries', {
    method: 'POST', token,
    body: { kind: 'nap', startedAt: '2001-01-01T23:30:00+09:00', endedAt: '2001-01-02T00:45:00+09:00' },
  });
  assert.equal(add.status, 201);
  assert.equal(add.data.source, 'app');
  assert.equal((await timeline('2001-01-01')).data.napMinutes, 30);
  assert.equal((await timeline('2001-01-02')).data.napMinutes, 45);
  const edit = await request(`/v1/entries/${add.data.id}`, {
    method: 'PUT', token, body: { kind: 'feed', startedAt: '2001-01-01T23:30:00+09:00', amount: 90 },
  });
  assert.equal(edit.status, 200);
  assert.equal((await timeline('2001-01-01')).data.feedMl, 90);
  assert.equal((await timeline('2001-01-02')).data.napMinutes, 0);
  assert.equal((await request(`/v1/entries/${add.data.id}`, { method: 'DELETE', token })).status, 200);
  assert.deepEqual((await timeline('2001-01-01')).data.entries, []);
  assert.equal((await request('/v1/disconnect', { method: 'POST', token })).status, 200);
  assert.equal((await timeline()).status, 401);

  await cluster.stop();
  running = false;
  assert.equal((await voice({ action: 'feed', amount: 100 })).status, 500);
});
