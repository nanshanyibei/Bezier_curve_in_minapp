/**
 * 数据删除闭环（单一清单来源）
 *
 * 云端 / 本机各删什么只在这里维护，隐私页只调用不拼列表；
 * 新增数据模块时在这里补一行即可。
 */
const cb = require('./cb');

/** 云端用户数据集合（attractions / attraction_details 为公共只读内容，不在内） */
const CLOUD_COLLECTIONS = [
  'diaries',
  'marks',
  'memories',
  'routes',
  'spot_marks',
  'wardrobe',
  'wardrobe_outfits',
  'food_favorites',
  'food_history',
  'food_custom',
  'chats'
];

/** 本地业务数据 key（清本机缓存时删除） */
const STORAGE_KEYS = [
  'diary.entries',
  'travel.marks',
  'travel.memories',
  'travel.routes',
  'travel.spotMarks',
  'wardrobe.items',
  'wardrobe.outfits',
  'food.favorites',
  'food.history',
  'food.custom_dishes',
  'chat.messages',
  'chat.updatedAt'
];

/** 明确保留：身份与元信息；待同步队列由同步逻辑自行消费 */
const KEEP_KEYS = [
  'food.seed.cache',
  'travel.userKey',
  'cb.openid',
  'sync.pending.v1',
  'sync.lastAt',
  'backup.lastExportAt',
  'backup.lastRestoreAt'
];

const FILE_CHUNK = 50; // 云开发 deleteFile 单次上限

/** 从本地回忆数据收集云存储 fileID（去重去空） */
function collectMemoryFileIds() {
  let data = null;
  try { data = wx.getStorageSync('travel.memories'); } catch (e) { /* ignore */ }
  const items = (data && data.items) || [];
  const seen = {};
  const ids = [];
  items.forEach(function (e) {
    ((e && e.photos) || []).forEach(function (p) {
      if (p && p.fileID && !seen[p.fileID]) {
        seen[p.fileID] = 1;
        ids.push(p.fileID);
      }
    });
  });
  return ids;
}

/** 从云端 memories 文档收集 fileID（覆盖「本机缓存已清、云端仍在」的场景） */
function collectCloudFileIds(docs) {
  const seen = {};
  const ids = [];
  (docs || []).forEach(function (d) {
    ((d && d.photos) || []).forEach(function (p) {
      if (p && p.fileID && !seen[p.fileID]) {
        seen[p.fileID] = 1;
        ids.push(p.fileID);
      }
    });
  });
  return ids;
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** 删除云存储文件（分片，任一片失败视为失败） */
function deleteFilesChunked(ids) {
  const groups = chunk(ids, FILE_CHUNK);
  let deleted = 0;
  let ok = true;
  return groups.reduce(function (p, group) {
    return p.then(function () {
      return cb.deleteFiles(group).then(function (r) {
        if (r) deleted += group.length;
        else ok = false;
      });
    });
  }, Promise.resolve()).then(function () {
    return { ok: ok, deleted: deleted, ids: ids };
  });
}

/** 清除本机缓存：只删 STORAGE_KEYS，保留 KEEP_KEYS */
function wipeLocal() {
  const removed = [];
  STORAGE_KEYS.forEach(function (k) {
    try {
      const v = wx.getStorageSync(k);
      if (v !== '' && v !== undefined && v !== null) {
        wx.removeStorageSync(k);
        removed.push(k);
      }
    } catch (e) { /* 单个 key 失败不影响其他 */ }
  });
  return { removed: removed };
}

/**
 * 删除云端全部用户数据
 * → { ok, reason?, collections:[{name,deleted,ok}], photos:{ok,deleted,ids} }
 */
function wipeCloud() {
  return cb.ready().then(function () {
    if (typeof cb.envConfigured === 'function' && !cb.envConfigured()) {
      return {
        ok: false,
        reason: 'no-cloud',
        collections: [],
        photos: { ok: true, deleted: 0, ids: [] }
      };
    }
    // 1) 回忆照片清单：优先云端 memories，失败或为空时回退本地
    return cb.fetchAll('memories').then(function (docs) {
      let ids = collectCloudFileIds(docs);
      if (!ids.length) ids = collectMemoryFileIds();
      if (!ids.length) return { ok: true, deleted: 0, ids: [] };
      return deleteFilesChunked(ids);
    }).catch(function () {
      const ids = collectMemoryFileIds();
      if (!ids.length) return { ok: false, deleted: 0, ids: [] };
      return deleteFilesChunked(ids).then(function (r) {
        return { ok: false, deleted: r.deleted, ids: r.ids };
      });
    }).then(function (photos) {
      // 2) 逐集合清空
      const jobs = CLOUD_COLLECTIONS.map(function (name) {
        return cb.clearCollection(name).then(function (n) {
          return { name: name, deleted: n, ok: n >= 0 };
        }).catch(function () {
          return { name: name, deleted: -1, ok: false };
        });
      });
      return Promise.all(jobs).then(function (cols) {
        const allColsOk = cols.every(function (c) { return c.ok; });
        return {
          ok: allColsOk && photos.ok,
          collections: cols,
          photos: photos
        };
      });
    });
  }).catch(function () {
    return {
      ok: false,
      reason: 'error',
      collections: [],
      photos: { ok: false, deleted: 0, ids: [] }
    };
  });
}

module.exports = {
  CLOUD_COLLECTIONS,
  STORAGE_KEYS,
  KEEP_KEYS,
  collectMemoryFileIds,
  wipeLocal,
  wipeCloud
};
