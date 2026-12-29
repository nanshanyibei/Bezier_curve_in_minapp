# 技术方案：日记导出/恢复 与 数据删除闭环

> 对应需求：`docs/mrd-diary-export-and-data-control.md` · 版本 v1.0 · 2026-12-28
> 目标：给出可直接照写的模块划分、接口签名、关键流程、异常分支与验证方式。

---

## 0. 方案总览

### 0.1 分层

```
页面层    pages/my/backup/backup.*        pages/my/privacy/privacy.*      pages/my/my.*
             │  IO / 交互 / 弹窗               │ 删除确认 / 结果展示              │ 入口卡片
             ▼                                 ▼                                  │
工具层    utils/diaryBackup.js（纯函数）     utils/wipe.js（清单 + 编排）
             │ buildMarkdown / validate      │ CLOUD_COLLECTIONS / STORAGE_KEYS
             │ / mergeEntries                │ wipeLocal / wipeCloud
             ▼                                 ▼
存储层    utils/diaryStore.js（新增 setEntries）  utils/cb.js（clearCollection / deleteFiles / fetchAll）
             │                                  │
             ▼                                  ▼
          wx.storage                        wx.cloud 数据库 + 云存储
```

核心原则：
- **纯函数与 IO 分离**：`diaryBackup.js` 不碰 `wx`（除可选的薄封装外，本方案把 IO 全部留在页面层），便于 `node --test` 直接测。
- **删除清单单一来源**：`wipe.js` 是唯一维护「删什么」的地方，隐私页只调用不拼列表。
- **不修改既有数据格式**：`diary.entries`、各 store 的 storage 结构、云集合字段全部不变，纯增量。

### 0.2 文件变更总览

| 文件 | 类型 | 职责 |
|---|---|---|
| `utils/diaryBackup.js` | 新增 | 纯函数：md 生成、JSON 备份生成、校验、合并、星期格式化 |
| `utils/wipe.js` | 新增 | 删除清单 + `wipeLocal` / `wipeCloud` / `collectMemoryFileIds` |
| `pages/my/backup/backup.{js,json,wxml,wxss}` | 新增 | 备份与恢复页 |
| `pages/my/my.{js,wxml,wxss}` | 修改 | 新增「数据备份与恢复」卡片 |
| `pages/my/privacy/privacy.{js,wxml}` | 修改 | 改为调 `wipe.js`；文案对齐；版本号改引 `utils/version.js`（若工程基线已合入） |
| `utils/diaryStore.js` | 修改 | 新增 `setEntries(entries)`（恢复用批量 upsert + 推云） |
| `utils/cb.js` | 修改 | `clearCollection` 对「集合不存在」返回 0 而非 -1 |
| `app.json` | 修改 | `pages` 追加 `pages/my/backup/backup` |
| `scripts/build.js` | 修改 | `PROD_PAGES` 追加同路径 |
| `README.md` | 修改 | 目录约定、云集合表 |
| `tests/diaryBackup.test.js`、`tests/wipe.test.js` | 新增 | 单测（依赖 `docs/mrd-engineering-baseline.md` 的测试框架） |

---

## 1. 模块 A：日记导出与恢复

### 1.1 `utils/diaryBackup.js`

纯 CommonJS 模块，只依赖全局 `Date`，可 Node 直跑。

```js
const APP_ID = 'bezier-workbench';
const BACKUP_TYPE = 'diary-backup';
const BACKUP_VERSION = 1;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

/** 本地日期字符串 YYYY-MM-DD（不用 toISOString，避免时区偏移） */
function fmtDate(ts) { /* new Date(ts) → 拼 y/m/d */ }

/** '2026-12-28' → '周日'；手动拆分构造 Date，兼容 iOS 不解析连字符 */
function weekOf(date) {
  const p = date.split('-').map(Number);
  return WEEK[new Date(p[0], p[1] - 1, p[2]).getDay()];
}

/** entries → Markdown 字符串（时间线升序） */
function buildMarkdown(entries, nowTs) { /* 见 1.2 示例 */ }

/** entries → JSON 备份对象 */
function buildBackup(entries, nowTs) {
  const list = (entries || []).filter((e) => e && e.date && e.text);
  return {
    app: APP_ID, type: BACKUP_TYPE, version: BACKUP_VERSION,
    exportedAt: nowTs, count: list.length,
    entries: list.map((e) => ({
      date: e.date, text: e.text, updatedAt: e.updatedAt || 0
    }))
  };
}

/**
 * 校验备份对象
 * → { ok, reason?, valid: [{date,text,updatedAt}], invalidCount }
 */
function validateBackup(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not-json' };
  if (obj.app !== APP_ID || obj.type !== BACKUP_TYPE) return { ok: false, reason: 'wrong-type' };
  if (!Array.isArray(obj.entries)) return { ok: false, reason: 'no-entries' };
  const valid = [];
  let invalidCount = 0;
  obj.entries.forEach((e) => {
    if (!e || !DATE_RE.test(String(e.date || '')) ||
        typeof e.text !== 'string' || !e.text.trim()) { invalidCount++; return; }
    valid.push({
      date: e.date,
      text: e.text.trim(),
      updatedAt: Number(e.updatedAt) || 0
    });
  });
  return { ok: true, valid, invalidCount };
}

/**
 * 合并：新者胜
 * local:  [{date,text,updatedAt}]
 * incoming: validateBackup().valid
 * → { entries: 合并后全量, changed: 真正需要写入的条目, added, updated, skipped }
 */
function mergeEntries(local, incoming) {
  const map = {};
  (local || []).forEach((e) => { if (e && e.date) map[e.date] = e; });
  const changed = [];
  let added = 0, updated = 0, skipped = 0;
  (incoming || []).forEach((e) => {
    const cur = map[e.date];
    if (cur && (cur.updatedAt || 0) >= e.updatedAt) { skipped++; return; }
    if (e.updatedAt === 0) e = Object.assign({}, e, { updatedAt: Date.now() }); // 备份缺时间戳视为最新
    map[e.date] = e;
    changed.push(e);
    if (cur) updated++; else added++;
  });
  return { entries: Object.keys(map).map((k) => map[k]), changed, added, updated, skipped };
}

module.exports = { APP_ID, BACKUP_TYPE, BACKUP_VERSION, MAX_IMPORT_BYTES,
  fmtDate, weekOf, buildMarkdown, buildBackup, validateBackup, mergeEntries };
```

边界约定：
- `mergeEntries` 的 `updatedAt === 0`（旧版备份无时间戳）兜底按「最新」处理，用 `Date.now()`；测试里通过注入固定 `nowTs` 避免不确定（实现上把 `nowTs` 作为可选第三参数，默认 `Date.now()`）。
- 备份内**同一日期重复条目**：`map` 覆盖，后出现的若 `updatedAt` 更大则生效（数组顺序自然处理）。
- `text` 统一 `trim()`；`\r\n` 在 `buildMarkdown` 中归一为 `\n`。
- 不对正文做任何转义。

### 1.2 Markdown 输出格式（精确到空行）

`buildMarkdown` 拼接规则：

```
---
title: 日记导出
exported_at: 2026-12-28
count: 128
source: 南山工作台
---

# 日记（128 篇）

## 2026-12-25 · 周五

今天把同步队列写完了，比预想的简单。

## 2026-12-26 · 周六

……
```

实现要点：
- 行数组 `lines.push(...)`，最后 `lines.join('\n')`；文件结尾保留单个 `\n`。
- 排序：`entries.slice().sort((a,b) => a.date < b.date ? -1 : 1)`（按字符串比较，`YYYY-MM-DD` 天然有序）。
- frontmatter 的 YAML 值均为安全字符（日期、数字、中文短语），无需引号。
- 过滤：`e && e.date && e.text && e.text.trim()`。

### 1.3 页面 `pages/my/backup/backup`

**data**

```js
{
  version: '',              // utils/version.js
  count: 0,                 // 日记篇数
  chars: 0,                 // 总字数
  lastExportAt: 0,          // storage: backup.lastExportAt
  lastRestoreAt: 0,         // storage: backup.lastRestoreAt
  busy: ''                  // '' | 'export-md' | 'export-json' | 'restore'
}
```

**方法**

| 方法 | 触发 | 行为 |
|---|---|---|
| `onShow` | 页面显示 | 读 `diaryStore.stats()`、`backup.lastExportAt/lastRestoreAt`，刷新 |
| `onExportMd` | 按钮 | 见 1.4 导出流程，`kind = 'md'` |
| `onExportJson` | 按钮 | 同上，`kind = 'json'` |
| `onImportJson` | 按钮 | 见 1.5 恢复流程 |
| `onBack` | 返回 | 默认导航 |

**WXML 结构**（沿用 `app.wxss` 变量与 `card / btn / btn-ghost / text-dim` 类）

```
<view class="page">
  <view class="card">
    <view class="card-title">数据概览</view>
    <view class="stats-row"> 日记 {{count}} 篇 / 共 {{chars}} 字 </view>
    <view class="text-dim">上次导出：{{lastExportText}} · 上次恢复：{{lastRestoreText}}</view>
  </view>

  <view class="card">
    <view class="row-title">导出全部日记（Markdown）</view>
    <view class="text-dim">生成一个 md 文件，可转发到电脑后放入 Obsidian</view>
    <button class="btn" disabled="{{busy}}" bindtap="onExportMd">导出 Markdown</button>
  </view>

  <view class="card"> JSON 备份，按钮 onExportJson </view>
  <view class="card"> 从 JSON 恢复，按钮 onImportJson，附说明「先发到文件传输助手，再从这里选择」 </view>

  <view class="footer text-dim">导出文件只保存在本机/聊天中，不上传服务器</view>
</view>
```

- 所有按钮 `disabled="{{!!busy}}"`，页面级防重复点击。
- 无日记时：`count === 0` 的导出按钮置灰，点击（若可点）Toast「还没有日记」。

### 1.4 导出流程（IO）

```js
async onExportMd() {
  if (this.data.busy || !this.data.count) { /* toast 或 return */ }
  this.setData({ busy: 'export-md' });
  try {
    const entries = diaryStore.list();                       // 已是倒序，buildMarkdown 内部重排
    const now = Date.now();
    const content = diaryBackup.buildMarkdown(entries, now);
    const fileName = 'diary-' + diaryBackup.fmtDate(now) + '.md';
    await this.saveShareOrCopy(fileName, content, 'export-md');
    wx.setStorageSync('backup.lastExportAt', now);
    this.setData({ lastExportAt: now });
  } catch (e) {
    wx.showToast({ title: '导出失败：' + (e.message || '请检查存储空间'), icon: 'none' });
  } finally {
    this.setData({ busy: '' });
  }
}
```

`saveShareOrCopy(fileName, content, kind)`：

```js
saveShareOrCopy(fileName, content, kind) {
  return new Promise((resolve, reject) => {
    const fs = wx.getFileSystemManager();
    const dir = wx.env.USER_DATA_PATH + '/export';
    try {
      try { fs.accessSync(dir); } catch (e) { fs.mkdirSync(dir, true); }
      this.pruneOldExports(fs, dir, 5);                     // 只留最近 5 个文件，防 USER_DATA_PATH 堆积
      const path = dir + '/' + fileName;
      fs.writeFileSync(path, content, 'utf8');
      this.shareFile(path, fileName).then((r) => {
        if (r === 'ok' || r === 'cancel') return resolve(r);
        // 不支持分享 → 剪贴板降级
        wx.setClipboardData({
          data: kind === 'md' ? content : content,
          success: () => { wx.showToast({ title: '当前环境不支持文件分享，已复制到剪贴板', icon: 'none', duration: 2500 }); resolve('clipboard'); },
          fail: () => reject(new Error('复制失败'))
        });
      });
    } catch (e) { reject(e); }
  });
}

shareFile(path, fileName) {
  return new Promise((resolve) => {
    if (!wx.canIUse('shareFileMessage')) return resolve('unsupported');
    wx.shareFileMessage({
      filePath: path, fileName: fileName,
      success: () => resolve('ok'),
      fail: (err) => {
        const msg = (err && err.errMsg) || '';
        resolve(/cancel/.test(msg) ? 'cancel' : 'unsupported');
      }
    });
  });
}

pruneOldExports(fs, dir, keep) {
  try {
    const files = fs.readdirSync(dir)
      .map((n) => ({ n, p: dir + '/' + n, t: fs.statSync(dir + '/' + n).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    files.slice(keep).forEach((f) => { try { fs.unlinkSync(f.p); } catch (e) {} });
  } catch (e) { /* 目录不存在或读失败：忽略 */ }
}
```

说明：
- `wx.shareFileMessage` 要求**用户手势直接触发**；整条链路上不能先 `await` 网络/长耗时操作再调用。本方案导出全程同步构造字符串 + 同步写文件，`shareFile` 紧随其后（微任务内），可正常拉起。若后续加异步步骤，需重排。
- `wx.canIUse('shareFileMessage')` 用于判断基础库能力；开发者工具 / PC 微信部分版本不支持时走剪贴板降级。
- 文件名固定带日期，同日多次导出覆盖同名文件（`writeFileSync` 覆盖写）。

### 1.5 恢复流程

```js
onImportJson() {
  if (this.data.busy) return;
  wx.chooseMessageFile({
    count: 1, type: 'file', extension: ['json'],
    success: (res) => {
      const f = res.tempFiles && res.tempFiles[0];
      if (!f) return;
      if (f.size > diaryBackup.MAX_IMPORT_BYTES) {
        return wx.showToast({ title: '文件过大（>5MB），无法恢复', icon: 'none' });
      }
      this.setData({ busy: 'restore' });
      wx.getFileSystemManager().readFile({
        filePath: f.path, encoding: 'utf8',
        success: (r) => this.applyBackup(r.data),
        fail: () => { this.setData({ busy: '' }); wx.showToast({ title: '文件读取失败', icon: 'none' }); }
      });
    }
    // fail: 用户取消时静默
  });
}

applyBackup(text) {
  let obj = null;
  try { obj = JSON.parse(text); } catch (e) { /* 下面统一处理 */ }
  const check = diaryBackup.validateBackup(obj);
  if (!check.ok) {
    this.setData({ busy: '' });
    const tip = check.reason === 'wrong-type' ? '不是本小程序导出的备份文件' : '文件无法解析';
    return wx.showModal({ title: '无法恢复', content: tip, showCancel: false });
  }
  const local = diaryStore.list();
  const merged = diaryBackup.mergeEntries(local, check.valid);
  const written = diaryStore.setEntries(merged.changed);   // 本地写入 + 逐条推云
  const now = Date.now();
  wx.setStorageSync('backup.lastRestoreAt', now);
  this.setData({ busy: '', lastRestoreAt: now });
  this.refresh();
  wx.showModal({
    title: '恢复完成',
    content: '恢复 ' + written + ' 篇（新增 ' + merged.added + '，更新 ' + merged.updated +
             '），跳过 ' + merged.skipped + ' 篇（本地较新）' +
             (check.invalidCount ? '，忽略 ' + check.invalidCount + ' 条无效数据' : ''),
    showCancel: false, confirmText: '知道了'
  });
}
```

### 1.6 `utils/diaryStore.js` 新增 `setEntries`

```js
/**
 * 批量 upsert（恢复用）：按日期覆盖写入并推云
 * entries: [{ date, text, updatedAt }]
 * 返回实际写入条数
 */
function setEntries(entries) {
  const list = (entries || []).filter(function (e) { return e && e.date && e.text; });
  if (!list.length) return 0;
  const all = loadAll();
  const map = {};
  all.forEach(function (e) { map[e.date] = e; });
  list.forEach(function (e) {
    map[e.date] = { date: e.date, text: e.text, updatedAt: e.updatedAt || Date.now() };
  });
  saveAll(Object.keys(map).map(function (k) { return map[k]; }));
  list.forEach(function (e) {
    var cur = map[e.date];
    cb.setDoc('diaries', e.date, {
      date: cur.date, text: cur.text, updatedAt: cur.updatedAt
    });
  });
  return list.length;
}
```

- 不复用 `save()`：`save()` 取原有条目的 `updatedAt`，恢复场景需要保留备份里的时间戳。
- 推云失败静默（与现有语义一致）；若「同步可靠性」方案已合入，此处改调 `syncQueue.set('diaries', e.date, {...})`，仅一行差异。
- 导出新增：`module.exports` 追加 `setEntries`。

### 1.7 边界与兼容

| 场景 | 处理 |
|---|---|
| 基础库 < 2.16.1 或无 `shareFileMessage` | `wx.canIUse` 为假 → 剪贴板降级 |
| 开发者工具 / PC 微信 | 同上，走剪贴板 |
| 用户取消分享 | `errMsg` 含 `cancel` → 静默，仍记录 `lastExportAt`（文件已生成） |
| `USER_DATA_PATH` 写满 | `writeFileSync` 抛错 → Toast「导出失败：…」；`pruneOldExports` 先清到 5 个降低概率 |
| 选择非 JSON 文件（扩展名过滤失效） | `JSON.parse` 失败 → validate 返回 `not-json` → 弹窗提示 |
| 备份内日期非法（如 `2026-13-40`） | 正则只校验格式；`weekOf` 用 `Date` 自动归一不抛错；不因日期语义错误阻断恢复 |
| 恢复时同一日期本地更新 | 跳过，计入 `skipped` |
| 备份缺少 `updatedAt` | 视为最新写入 |
| 连续点击恢复 | `busy` 锁 + 弹窗单例 |
| 恢复后云端 | `setEntries` 逐条 `cb.setDoc`；若离线，依赖同步队列补推（另一方案） |
| 文案合规 | 页面任何文本**不得出现英文 `AI` 字样**（`build.js` 的 `FORBIDDEN` 会拦截） |

### 1.8 单测用例（`tests/diaryBackup.test.js`）

| 用例 | 断言 |
|---|---|
| `buildMarkdown` 空数组 | 含 frontmatter，`count: 0`，`# 日记（0 篇）`，无 `##` |
| `buildMarkdown` 3 篇乱序 | `##` 按日期升序；星期正确（固定日期验证：2026-12-28 → 周一，2026-12-25 → 周五）；`\r\n` 被归一 |
| `buildMarkdown` 正文含 `#标题` / 列表 / emoji | 原样保留 |
| `buildBackup` 过滤空文本 | `count` 与 `entries.length` 一致；字段齐全 |
| `validateBackup`：null / `{}` / 错 app / entries 非数组 / 混入坏条目 | 分别返回对应 `reason` 或 `invalidCount` |
| `mergeEntries`：本地新 → skipped；备份新 → updated；新增 → added；同批重复日期 → 后者生效 | `changed` 内容与计数 |
| `mergeEntries` 备份 `updatedAt=0` | 用注入 now 填时间戳 |
| `diaryStore.setEntries`（fake cb + wx stub） | storage 合并正确、未传日期不受影响、`cb.setDoc` 调用次数与参数 |

---

## 2. 模块 B：数据删除闭环

### 2.1 `utils/wipe.js`

```js
const cb = require('./cb');

const CLOUD_COLLECTIONS = [
  'diaries', 'marks', 'memories', 'routes', 'spot_marks',
  'wardrobe', 'wardrobe_outfits',
  'food_favorites', 'food_history', 'food_custom', 'chats'
];

/** 本地业务数据（清本机时删） */
const STORAGE_KEYS = [
  'diary.entries',
  'travel.marks', 'travel.memories', 'travel.routes', 'travel.spotMarks',
  'wardrobe.items', 'wardrobe.outfits',
  'food.favorites', 'food.history', 'food.custom_dishes',
  'chat.messages', 'chat.updatedAt'
];

/** 明确保留（身份与元信息，不在此清） */
const KEEP_KEYS = [
  'food.seed.cache', 'travel.userKey', 'cb.openid',
  'sync.pending.v1', 'sync.lastAt', 'backup.lastExportAt', 'backup.lastRestoreAt'
];

/** 从本地回忆数据收集云存储 fileID（去重去空） */
function collectMemoryFileIds() {
  let data = null;
  try { data = wx.getStorageSync('travel.memories'); } catch (e) {}
  const items = (data && data.items) || [];
  const set = {};
  items.forEach(function (e) {
    ((e && e.photos) || []).forEach(function (p) {
      if (p && p.fileID) set[p.fileID] = 1;
    });
  });
  return Object.keys(set);
}

function wipeLocal() {
  const removed = [];
  STORAGE_KEYS.forEach(function (k) {
    try {
      if (wx.getStorageSync(k) !== '' && wx.getStorageSync(k) !== undefined) {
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
      return { ok: false, reason: 'no-cloud', collections: [], photos: { ok: true, deleted: 0 } };
    }
    // 照片清单优先用云端 memories（覆盖「本地缓存已清、云端还在」的场景），失败回退本地
    return cb.fetchAll('memories').then(function (docs) {
      const ids = [];
      const seen = {};
      (docs || []).forEach(function (d) {
        ((d && d.photos) || []).forEach(function (p) {
          if (p && p.fileID && !seen[p.fileID]) { seen[p.fileID] = 1; ids.push(p.fileID); }
        });
      });
      if (!ids.length) {
        collectMemoryFileIds().forEach(function (id) {
          if (!seen[id]) { seen[id] = 1; ids.push(id); }
        });
      }
      if (!ids.length) return { ok: true, deleted: 0, ids: [] };
      return cb.deleteFiles(ids).then(function (ok) {
        return { ok: ok, deleted: ok ? ids.length : 0, ids: ids };
      });
    }).catch(function () {
      return { ok: false, deleted: 0, ids: [] };
    }).then(function (photos) {
      const jobs = CLOUD_COLLECTIONS.map(function (name) {
        return cb.clearCollection(name).then(function (n) {
          return { name: name, deleted: n, ok: n >= 0 };
        }).catch(function () {
          return { name: name, deleted: -1, ok: false };
        });
      });
      return Promise.all(jobs).then(function (cols) {
        return {
          ok: cols.every(function (c) { return c.ok; }) && photos.ok,
          collections: cols,
          photos: photos
        };
      });
    });
  }).catch(function () {
    return { ok: false, reason: 'error', collections: [], photos: { ok: false, deleted: 0 } };
  });
}

module.exports = { CLOUD_COLLECTIONS, STORAGE_KEYS, KEEP_KEYS,
  collectMemoryFileIds, wipeLocal, wipeCloud };
```

### 2.2 `utils/cb.js`：`clearCollection` 容错改造（关键）

现状 `clearCollection` 依赖 `fetchAll`，集合不存在或拉取失败都返回 `null` → 返回 `-1` → 会被误判为「删除失败」。用户可能从未创建过 `routes` / `food_custom` 等集合，必须区分：

```js
function clearCollection(collectionName) {
  return ready().then(() => {
    if (!envConfigured()) return -1;
    return db().collection(collectionName).count().then((res) => {
      if (!res || !res.total) return 0;                    // 空集合 / 不存在
      return fetchAll(collectionName).then((docs) => {
        if (!docs) return -1;
        const col = db().collection(collectionName);
        const jobs = docs.map((d) => col.doc(d._id).remove().catch(() => null));
        return Promise.all(jobs).then((rs) => rs.filter(Boolean).length);
      });
    }).catch((err) => {
      const msg = (err && (err.errMsg || err.message)) || '';
      const code = err && err.errCode;
      // 集合不存在（-502005）视为无数据可删
      if (code === -502005 || /not exist|collection not found|DATABASE_COLLECTION_NOT_EXIST/i.test(msg)) return 0;
      console.error('[cb] 清空集合失败:', collectionName, msg);
      return -1;
    });
  });
}
```

说明：
- 用 `.count()` 预处理：不存在的集合直接由 catch 返回 0；`total === 0` 时不再 `fetchAll`，省一次请求。
- 真正失败（权限/网络）仍返回 `-1`，页面据此提示失败集合。
- 该改动对现有隐私页调用方完全向后兼容（返回值语义不变：条数 / -1）。

### 2.3 回忆照片清理的边界

| 场景 | 行为 |
|---|---|
| 本地有 memories，云端也有 | `cb.fetchAll('memories')` 拿到全部 fileID → 一次 `deleteFile`（云开发单次上限 50 个；超过则分批，见下） |
| 之前点过「清除本机缓存」，本地 memories 空 | 仍能从云端拉到 fileID 删除，不产生孤儿 |
| `fetchAll('memories')` 失败（弱网） | 回退 `collectMemoryFileIds()`；若也为空则跳过照片清理，但 `photos.ok` 不会为 false（无法判断）；集合删除照常 |
| fileID 数量 > 50 | `cb.deleteFiles` 内部或 wipe 内按 50 分片顺序调用，任一片失败 `photos.ok = false` |
| 删除失败（文件已不存在） | 云开发 `deleteFile` 返回 fileList 中每项 status；整体不抛错视为成功 |

> 实现时在 `wipe.js` 增加 `chunk(ids, 50)` 分片；`cb.deleteFiles` 保持现有签名（数组进、boolean 出）。

### 2.4 隐私页改造（`pages/my/privacy/privacy.js`）

```js
const wipe = require('../../../utils/wipe');
const version = require('../../../utils/version').VERSION; // 工程基线合入前先写死 '1.2.0'

Page({
  data: { version },

  onClearAll() {
    wx.showActionSheet({
      itemList: ['清除本机缓存（云端保留）', '删除云端数据（彻底删除）'],
      success: (res) => {
        if (res.tapIndex === 0) this.clearLocal();
        else if (res.tapIndex === 1) this.confirmCloud();
      }
    });
  },

  clearLocal() {
    wx.showModal({
      title: '清除本机缓存',
      content: '只删除本机保存的内容。云端数据保留，下次打开会自动同步回来。',
      confirmText: '清除', confirmColor: '#ef7d7d',
      success: (res) => {
        if (!res.confirm) return;
        wipe.wipeLocal();
        wx.showToast({ title: '已清除本机缓存', icon: 'success' });
      }
    });
  },

  // 第一次确认：列类别 + 引导备份
  confirmCloud() {
    wx.showModal({
      title: '删除云端数据',
      content: '将永久删除云端保存的全部日记、旅行足迹与回忆照片、路线、景区标记、衣橱与搭配、今天吃什么数据、对话记录，无法恢复。\n建议先导出 JSON 备份。',
      cancelText: '取消',
      confirmText: '继续删除',
      confirmColor: '#ef7d7d',
      success: (res) => {
        if (!res.confirm) return;
        this.confirmCloudAgain();
      }
    });
  },

  // 第二次确认：不可恢复
  confirmCloudAgain() {
    wx.showModal({
      title: '再次确认',
      content: '云端数据将被永久删除，且本机对应缓存也会清空。确定继续？',
      confirmText: '永久删除', confirmColor: '#ef7d7d',
      success: (res) => {
        if (!res.confirm) return;
        this.doWipeCloud();
      }
    });
  },

  doWipeCloud() {
    wx.showLoading({ title: '正在删除', mask: true });
    wipe.wipeCloud().then((r) => {
      wx.hideLoading();
      if (r.ok) {
        wipe.wipeLocal();
        wx.showToast({ title: '已删除云端数据', icon: 'success' });
        return;
      }
      if (r.reason === 'no-cloud') {
        return wx.showModal({ title: '未配置云端', content: '当前未连接云端，无需删除。', showCancel: false });
      }
      const failed = (r.collections || []).filter((c) => !c.ok).map((c) => c.name);
      if (!r.photos.ok) failed.push('回忆照片');
      wx.showModal({
        title: '部分数据删除失败',
        content: '以下数据未能删除：' + (failed.join('、') || '未知') + '。本机数据已保留，请检查网络后重试。',
        showCancel: false
      });
    });
  }
});
```

关于「先导出备份」按钮：`wx.showModal` 只支持两个按钮，三分支需用自定义弹层或 `showActionSheet`（最多 6 项）。**落地取舍**：MVP 用两按钮弹窗（取消 / 继续删除），文案中写「建议先导出 JSON 备份」；不单独做「先导出备份」跳转按钮（避免自绘弹层），备份入口在我的页卡片。若产品坚持三分支，则用 `showActionSheet` 实现（`取消` / `先导出备份` / `继续删除`）。

**隐私页 WXML 文案 diff**

| 段落 | 现状 | 目标 |
|---|---|---|
| 我们收集什么 | 日记、旅行标记、回忆文字与照片、衣橱衣物与照片、搭配图 | 追加：旅行路线、5A 景区标记、今天吃什么（收藏、历史、自定义菜品）、对话记录 |
| 数据存储位置 | 文字与回忆照片存私有云存储 | 补充「路线、景区标记、美食数据同样保存于你的私有云数据库」 |
| 你的控制权 | 可删单条、可一次性清除全部本地数据 | 改为：可在「我的 → 隐私保护指引」清除本机缓存或删除云端全部数据（含回忆照片）；卸载仅清本机缓存 |
| 按钮文案 | 清除本机全部数据 | 保持（弹出的 ActionSheet 两档不变） |
| 更新日期 | 2026-11-12 | 发布日 |

### 2.5 我的页入口卡片

`pages/my/my.wxml`，在「隐私保护指引」上方插入：

```html
<view class="card row" bindtap="onBackup">
  <view class="row-main">
    <view class="row-title">数据备份与恢复</view>
    <view class="text-dim">导出日记 Markdown / JSON 备份 / 从备份恢复</view>
  </view>
  <text class="row-arrow">›</text>
</view>
```

`my.js`：

```js
onBackup() { wx.navigateTo({ url: '/pages/my/backup/backup' }); }
```

样式复用现有 `.card .row .row-main .row-title .row-arrow`，无需新增 wxss。

### 2.6 单测（`tests/wipe.test.js`）

| 用例 | 断言 |
|---|---|
| `wipeLocal` 有数据/无数据 | 删除 STORAGE_KEYS 全部；保留 KEEP_KEYS；`removed` 列表正确 |
| `collectMemoryFileIds` 多条目多照片、重复 fileID、空 photos | 去重、去空 |
| `wipeCloud` 正常 | `cb.clearCollection` 调用 11 次，任意失败 → `ok:false` 且列出失败集合 |
| `wipeCloud` 未配置云 | 返回 `{ ok:false, reason:'no-cloud' }`，不调用 clearCollection |
| `wipeCloud` 云端 memories 有照片、本地空 | 调 `deleteFiles` 且 ids 来自云端 |
| `wipeCloud` 云端 fetchAll 失败 | 回退本地 fileID；集合照删 |
| `cb.clearCollection` 集合不存在错误 | 返回 0（fake db 抛 `{errCode:-502005}`） |

---

## 3. 实施顺序

| 步骤 | 内容 | 完成标志 |
|---|---|---|
| S1 | `utils/diaryBackup.js` + 单测 | `node --test tests/diaryBackup.test.js` 通过 |
| S2 | `diaryStore.setEntries` + 单测 | 同上 |
| S3 | `pages/my/backup` 四件套 + `app.json` / `build.js` 白名单 | 开发者工具真机预览可导出、恢复 |
| S4 | `utils/wipe.js` + `cb.clearCollection` 容错 + 单测 | `node --test tests/wipe.test.js` 通过 |
| S5 | 隐私页改调用 + 文案；我的页入口卡片 | 真机点删，各集合清空 |
| S6 | README 补目录/云集合；`node scripts/build.js prod` 回归 | 构建通过、主包增量 < 20KB |

---

## 4. 验证清单（真机）

- [ ] iOS 真机：写 3 篇含中文标点/emoji/`#标签` 的日记 → 导出 md → 分享到文件传输助手 → 电脑打开 → Obsidian 导入格式正确。
- [ ] Android 真机：同上。
- [ ] 开发者工具：分享不支持 → 剪贴板降级提示出现，剪贴板内容为完整 md。
- [ ] 导出 JSON → 隐私页删云端 + 清本机 → 从聊天选该 JSON 恢复 → 篇数/正文/日期一致；云端 `diaries` 有文档。
- [ ] 重复导入同文件 → 全部跳过。
- [ ] 非备份 JSON → 提示不是备份文件，无写入。
- [ ] 收藏美食、写路线、写带图回忆、标 5A、建搭配后执行「删除云端数据」→ 11 集合全空 + 云存储 `photos/` 对应文件清空；`attractions` 未受影响；本机 12 个 key 不存在。
- [ ] 先「清除本机缓存」再删云端 → 回忆照片仍被清（来自云端 fetchAll）。
- [ ] 删除中断网 → 提示失败集合，本机不清。
- [ ] 杀进程重开再删 → 幂等成功。
- [ ] `node scripts/build.js prod` 通过；`npm test` 通过。

---

## 5. 回滚与风险

| 风险 | 说明 | 应对 |
|---|---|---|
| `shareFileMessage` 真机拉不起（异步时机） | 整条链路必须保持同步构造 + 同步写文件，中间不得插 `await` 云请求 | 代码评审检查点；真机首测项 |
| 集合不存在被当失败 | 已通过 `count()` + `-502005` 识别处理 | 单测覆盖 |
| `deleteFile` 单次 50 上限 | 分片 50 | 单测覆盖分片逻辑 |
| `chats` 集合实际是否有数据 | 对话记录是否云端落库取决于现有 `cloudfunctions/chat`；删空不影响 | 返回 `deleted: 0` 正常 |
| 构建关键词拦截 | 新页面文案含英文 `AI` 会导致 prod 构建失败 | 文案避免；`check.js`（工程基线）提前拦截 |
| 回滚 | 全部为新增文件 + 少量追加；删掉备份页与 `wipe.js` 引用即可回退 | 单 commit 提交，便于 revert |

---

## 6. 明确不在本方案内

- Markdown 反向导入、按年导出、压缩包。
- 备份加密。
- 删除前自动生成备份文件（仅文案提示）。
- 将导出/恢复逻辑沉淀为通用文件工具（当前仅一处使用）。
