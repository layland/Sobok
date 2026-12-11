import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';

test('Bixby handlers use the HTTPS journal endpoint and speak the committed result', async () => {
  const context = createContext({});
  const key = 'capsule-test-key';
  let address = 'https://journal.example.com/';
  let response = { status: 200, parsed: { reply: '분유 100밀리리터 기록했어요.' } };
  const calls = [];
  const mocks = {
    http: { postUrl: (...args) => { calls.push(args); return response; } },
    config: { get: (name) => name === 'journal.url' ? address : undefined },
    secret: { get: (name) => name === 'journal.voiceKey' ? key : undefined },
  };

  const modules = new Map();
  async function load(name) {
    if (modules.has(name)) return modules.get(name);
    const module = Object.hasOwn(mocks, name)
      ? new SyntheticModule(['default'], function () { this.setExport('default', mocks[name]); }, { context })
      : new SourceTextModule(await readFile(new URL(`../capsule/code/${name}`, import.meta.url), 'utf8'), { context });
    modules.set(name, module);
    return module;
  }
  async function handler(name) {
    const module = await load(name);
    await module.link(load);
    await module.evaluate();
    return module.namespace.default;
  }

  const recordFeed = await handler('RecordFeed.js');
  assert.match(recordFeed({}), /몇 밀리리터/);
  assert.equal(calls.length, 0);
  assert.equal(recordFeed({ amount: 100 }), '분유 100밀리리터 기록했어요.');
  const [url, payload, options] = calls[0];
  assert.equal(url, 'https://journal.example.com/v1/voice');
  assert.equal(payload.amount, 100);
  assert.equal(payload.action, 'feed');
  assert.match(payload.requestId, /^[\w-]+$/);
  assert.equal(options.headers.Authorization, `Bearer ${key}`);
  assert.equal(options.passAsJson, true);

  const startNap = await handler('StartNap.js');
  response = { status: 200, parsed: { reply: '낮잠 시작을 기록했어요.' } };
  assert.equal(startNap(), '낮잠 시작을 기록했어요.');
  assert.equal(calls.at(-1)[1].action, 'nap_start');
  const endNap = await handler('EndNap.js');
  response = { status: -1 };
  assert.match(endNap(), /저장 상태를 확인할 수 없어요/);
  assert.equal(calls.at(-1)[1].action, 'nap_end');

  address = 'http://journal.example.com';
  assert.match(startNap(), /연결 설정/);
  assert.equal(calls.length, 3);
});
