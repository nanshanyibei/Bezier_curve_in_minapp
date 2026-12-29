const test = require('node:test');
const assert = require('node:assert');
const { createWxStub, installCb, freshRequire } = require('./helpers/wx-stub');

function setup() {
  const pushes = [];
  const cb = {
    ready: () => Promise.resolve(true),
    envConfigured: () => true,
    setDoc: (col, id, data) => { pushes.push({ col, id, data }); return Promise.resolve(true); },
    removeDoc: () => Promise.resolve(true),
    listDocs: () => Promise.resolve([])
  };
  installCb(cb);
  const store = freshRequire('utils/diaryStore');
  return { store, pushes };
}

test('setEntries 按日期 upsert、保留时间戳、推云', () => {
  global.wx = createWxStub({
    'diary.entries': { entries: [{ date: '2026-12-27', text: 'old', updatedAt: 10 }] }
  });
  const { store, pushes } = setup();
  const n = store.setEntries([
    { date: '2026-12-28', text: ' hi ', updatedAt: 123 },
    { date: '2026-12-27', text: 'new', updatedAt: 456 },
    { date: '2026-12-26', text: '   ', updatedAt: 1 }, // 空文本被过滤
    null
  ]);
  assert.strictEqual(n, 2);
  const all = wx.getStorageSync('diary.entries').entries;
  assert.strictEqual(all.length, 2);
  const d27 = all.find((e) => e.date === '2026-12-27');
  assert.strictEqual(d27.text, 'new');
  assert.strictEqual(d27.updatedAt, 456);
  const d28 = all.find((e) => e.date === '2026-12-28');
  assert.strictEqual(d28.text, 'hi');
  assert.deepStrictEqual(pushes.map((p) => p.id).sort(), ['2026-12-27', '2026-12-28']);
  assert.strictEqual(pushes.find((p) => p.id === '2026-12-28').data.updatedAt, 123);
});

test('setEntries 空数组不写 storage', () => {
  global.wx = createWxStub();
  const { store, pushes } = setup();
  assert.strictEqual(store.setEntries([]), 0);
  assert.strictEqual(wx.getStorageSync('diary.entries'), '');
  assert.strictEqual(pushes.length, 0);
});

test('pullCloud 新者胜合并', () => {
  global.wx = createWxStub({
    'diary.entries': { entries: [{ date: '2026-12-27', text: 'local-new', updatedAt: 300 }] }
  });
  const cb = {
    ready: () => Promise.resolve(true),
    envConfigured: () => true,
    setDoc: () => Promise.resolve(true),
    removeDoc: () => Promise.resolve(true),
    listDocs: () => Promise.resolve([
      { date: '2026-12-27', text: 'remote-old', updatedAt: 100 },
      { date: '2026-12-28', text: 'remote-new', updatedAt: 200 }
    ])
  };
  installCb(cb);
  const store = freshRequire('utils/diaryStore');
  return store.pullCloud().then((r) => {
    assert.strictEqual(r.changed, true);
    const all = wx.getStorageSync('diary.entries').entries;
    assert.strictEqual(all.find((e) => e.date === '2026-12-27').text, 'local-new');
    assert.strictEqual(all.find((e) => e.date === '2026-12-28').text, 'remote-new');
  });
});
