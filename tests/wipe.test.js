const test = require('node:test');
const assert = require('node:assert');
const { createWxStub, installCb, freshRequire } = require('./helpers/wx-stub');

function makeFakeCb(overrides) {
  const calls = { clear: [], deleteFiles: [] };
  const base = {
    ready: () => Promise.resolve(true),
    envConfigured: () => true,
    fetchAll: () => Promise.resolve([]),
    deleteFiles: (ids) => { calls.deleteFiles.push(ids.slice()); return Promise.resolve(true); },
    clearCollection: (name) => { calls.clear.push(name); return Promise.resolve(1); }
  };
  const cb = Object.assign(base, overrides || {});
  cb._calls = calls;
  return cb;
}

function loadWipe() {
  const cb = makeFakeCb();
  installCb(cb);
  const wipe = freshRequire('utils/wipe');
  return { wipe, cb };
}

test('wipeLocal 删除业务 key，保留 KEEP_KEYS', () => {
  global.wx = createWxStub({
    'diary.entries': { entries: [] },
    'travel.memories': { items: [] },
    'food.favorites': { ids: [] },
    'food.seed.cache': { ts: 1 },
    'travel.userKey': 'u_1',
    'backup.lastExportAt': 1
  });
  const { wipe } = loadWipe();
  const r = wipe.wipeLocal();
  assert.ok(r.removed.includes('diary.entries'));
  assert.ok(r.removed.includes('travel.memories'));
  assert.ok(r.removed.includes('food.favorites'));
  assert.strictEqual(wx.getStorageSync('diary.entries'), '');
  assert.ok(wx.getStorageSync('food.seed.cache'));
  assert.strictEqual(wx.getStorageSync('travel.userKey'), 'u_1');
  assert.strictEqual(wx.getStorageSync('backup.lastExportAt'), 1);
});

test('wipeLocal 空 storage 不报错', () => {
  global.wx = createWxStub();
  const { wipe } = loadWipe();
  assert.deepStrictEqual(wipe.wipeLocal().removed, []);
});

test('collectMemoryFileIds 去重去空', () => {
  global.wx = createWxStub({
    'travel.memories': {
      items: [
        { photos: [{ fileID: 'a' }, { fileID: 'b' }] },
        { photos: [{ fileID: 'a' }, { local: 'x' }] },
        { photos: [] }
      ]
    }
  });
  const { wipe } = loadWipe();
  assert.deepStrictEqual(wipe.collectMemoryFileIds(), ['a', 'b']);
});

test('wipeCloud 正常：11 集合 + 云端回忆照片', () => {
  global.wx = createWxStub();
  const cb = makeFakeCb({
    fetchAll: () => Promise.resolve([
      { photos: [{ fileID: 'f1' }, { fileID: 'f2' }] }
    ])
  });
  installCb(cb);
  const wipe = freshRequire('utils/wipe');
  return wipe.wipeCloud().then((r) => {
    assert.strictEqual(r.ok, true);
    assert.strictEqual(cb._calls.clear.length, 11);
    assert.deepStrictEqual(cb._calls.deleteFiles[0], ['f1', 'f2']);
    assert.strictEqual(r.photos.deleted, 2);
    assert.ok(r.collections.every((c) => c.ok));
  });
});

test('wipeCloud 云端无照片时回退本地收集', () => {
  global.wx = createWxStub({
    'travel.memories': { items: [{ photos: [{ fileID: 'local1' }] }] }
  });
  const cb = makeFakeCb();
  installCb(cb);
  const wipe = freshRequire('utils/wipe');
  return wipe.wipeCloud().then((r) => {
    assert.strictEqual(r.ok, true);
    assert.deepStrictEqual(cb._calls.deleteFiles[0], ['local1']);
  });
});

test('wipeCloud 照片超 50 个分片', () => {
  global.wx = createWxStub();
  const photos = [];
  for (let i = 0; i < 120; i++) photos.push({ fileID: 'f' + i });
  const cb = makeFakeCb({ fetchAll: () => Promise.resolve([{ photos: photos }]) });
  installCb(cb);
  const wipe = freshRequire('utils/wipe');
  return wipe.wipeCloud().then((r) => {
    assert.strictEqual(cb._calls.deleteFiles.length, 3);
    assert.strictEqual(cb._calls.deleteFiles[0].length, 50);
    assert.strictEqual(cb._calls.deleteFiles[2].length, 20);
    assert.strictEqual(r.photos.deleted, 120);
  });
});

test('wipeCloud 单个集合失败：ok=false 且能列出名称', () => {
  global.wx = createWxStub();
  const cb = makeFakeCb({
    clearCollection: (name) => Promise.resolve(name === 'routes' ? -1 : 0)
  });
  installCb(cb);
  const wipe = freshRequire('utils/wipe');
  return wipe.wipeCloud().then((r) => {
    assert.strictEqual(r.ok, false);
    const failed = r.collections.filter((c) => !c.ok).map((c) => c.name);
    assert.deepStrictEqual(failed, ['routes']);
  });
});

test('wipeCloud 未配置云环境', () => {
  global.wx = createWxStub();
  const cb = makeFakeCb({ envConfigured: () => false });
  installCb(cb);
  const wipe = freshRequire('utils/wipe');
  return wipe.wipeCloud().then((r) => {
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.reason, 'no-cloud');
    assert.strictEqual(cb._calls.clear.length, 0);
  });
});
