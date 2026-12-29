# MRD：同步可靠性 · 待同步队列 · 手动同步

> 版本 v1.0 · 2026-12-28 · 作者：南山
> 关联现状：`app.js`（`syncPromise` / `syncFromCloud`）、`utils/cb.js`、`utils/foodStore.js`、`utils/diaryStore.js`、`utils/spotStore.js`、`pages/my/my.{js,wxml}`、`utils/memoryStore.js` / `wardrobeStore.js` / `outfitStore.js` / `routeStore.js`（已有 `synced` + `syncPending` 机制）

---

## 0. 背景与目标

### 0.1 现状问题

| # | 问题 | 代码依据 |
|---|---|---|
| 1 | 写入云端失败只有 `console.error`，无重试，数据永远停在本地 | `cb.setDoc` / `cb.removeDoc` 失败返回 `false`，调用方多数未处理返回值的失败分支 |
| 2 | 日记写入失败后**没有任何路径再补推**：`pullCloud` 只拉不推，`updatedAt` 新者胜只能保住本地不被覆盖，云端始终缺 | `utils/diaryStore.js:51-61`（`cb.setDoc` 未接 `.then`）、`pullCloud` 仅合并拉取 |
| 3 | 今天吃什么全部写入不补推：收藏、历史、自定义菜品增删改 | `utils/foodStore.js` 的 `toggleFavorite` / `pushHistory` / `addCustomDish` / `updateCustomDish` / `removeCustomDish` |
| 4 | 5A 标记写入不补推 | `utils/spotStore.js:99-103` |
| 5 | 「我的」页「数据同步」卡片不可点，无手动同步、无上次同步时间、失败无感知 | `pages/my/my.wxml:10-17` 无 `bindtap`；`my.js` 只展示 `syncText` |
| 6 | 启动同步（`app.js` 的 `syncPromise`）失败静默 `catch(() => null)`，用户完全不知道云端是否同步成功 | `app.js:36-43` |
| 7 | 离线改完再上线，不会自动补推，只能等下次冷启动 | 无网络恢复监听 |
| 8 | `app.js` 的 `syncFromCloud` 不包含今天吃什么数据（food 自带拉取，但不在统一同步结果内） | `app.js:55-69` 只列 5 个 store |

### 0.2 目标

- 所有用户写操作 **先落本地，最终必达云端**：写入失败自动入待同步队列，网络恢复或手动同步时补推。
- 启动同步与手动同步共用一套逻辑 `app.syncNow()`，返回明确结果。
- 「我的」页同步卡片可点、有状态、有上次同步时间、有待同步条数。
- 改动集中在少量文件，不改动已有 `synced/syncPending` 机制的 4 个 store 的数据结构。

### 0.3 成功标准

- 断网下：收藏美食、保存日记、标 5A → 我的页显示待同步 N 条 → 恢复网络 10 秒内自动补推，云端出现对应文档，待同步清零。
- 断网下取消收藏（先收后取消）→ 队列只剩一条 `remove`，补推后云端无该文档且不会复活。
- 点击同步卡片可触发一次完整同步，进行中有明确 loading 态，完成后展示「刚刚同步」。
- 没有网络 / 未登录 / 云环境未配置时，页面文案准确，不误报「已同步」。

---

## 1. 功能清单总览

| # | 功能 | 优先级 | 一句话 |
|---|---|---|---|
| F1 | 待同步队列 `syncQueue` | P0 | 写失败入队、可 flush、同文档合并、上限保护 |
| F2 | 接入队列：日记 / 美食 / 5A 标记 | P0 | 替换裸 `cb.setDoc` / `cb.removeDoc` |
| F3 | 统一同步入口 `app.syncNow()` | P0 | 启动与手动共用：flush 队列 → 各 store `syncPending` → 全量拉取 |
| F4 | 我的页同步卡片可点 + 状态展示 | P0 | 手动同步、上次同步时间、待同步条数、进行中态 |
| F5 | 网络恢复自动补推 | P1 | `wx.onNetworkStatusChange` 触发静默 `syncNow` |
| F6 | 失败原因可见 | P1 | 最近一次同步失败原因（断网/超时/云未配置）缓存并在卡片副标题展示 |

---

## 2. 模块一：待同步队列（F1 / F2）

### 2.1 数据模型

Storage key：`sync.pending.v1`

```json
{
  "items": [
    {
      "key": "set:food_favorites:d_123",
      "op": "set",
      "col": "food_favorites",
      "id": "d_123",
      "data": { "dishId": "d_123", "createdAt": 1798531200000 },
      "at": 1798531200000,
      "tries": 0
    }
  ]
}
```

合并规则（入队时执行）：
- `key = op + ':' + col + ':' + id`；同 `col + id` 只保留一条最新意图：
  - `remove` 覆盖先前的 `set` / `remove`（最终状态是删除）；
  - `set` 覆盖先前的 `set` / `remove`（最终状态以最后一次写入为准）；
- 每次入队重置 `tries = 0`，`at` 更新为当前时间。
- 队列上限 **200** 条：超出时丢弃 `at` 最旧的条目（理论上不会发生，属兜底）。
- 顺序：按 `at` 升序 flush（FIFO）。

### 2.2 接口（`utils/syncQueue.js`）

```js
module.exports = {
  set(col, id, data),   // 立即尝试 cb.setDoc；失败（含抛错/超时）→ 入队；返回 Promise<boolean>（是否已直推成功）
  remove(col, id),      // 同上，对应 cb.removeDoc
  flush(),              // Promise<{ ok, done, left }>：逐条重放；遇失败停止本轮，保留剩余
  count(),              // 当前待同步条数（同步读 storage）
  list(),               // 调试/展示用
  clear()               // 清空队列（仅测试与清数据时用）
};
```

`flush()` 规则：
- 入口检查：`cb.ready()`、已登录（`cb.getLoginInfo().logged`）、云环境已配置；任一不满足直接返回 `{ ok: false, left: count() }`，不消耗 `tries`。
- 逐条重放：`set` → `cb.setDoc`，`remove` → `cb.removeDoc`；成功移除该条并写回 storage；失败 `tries + 1` 并**停止本轮**（避免网络不通时 200 条全部超时）。
- 单条 `tries > 5` 不丢弃，但不再自动重试（保留在列表，仅手动同步时重试一次，避免死循环）。MVP 可简化为「始终保留」。
- 每条重放前先落盘一次，避免中途杀进程丢失进度。
- 防重入：模块内 `_flushing` 标志，并发调用返回同一 Promise。

### 2.3 接入点

| 模块 | 现状 | 改造 |
|---|---|---|
| `utils/diaryStore.js` `save()` | `cb.setDoc` / `cb.removeDoc` 裸调 | 改调 `syncQueue.set('diaries', date, {...})` / `syncQueue.remove('diaries', date)` |
| `utils/foodStore.js` `toggleFavorite` | 裸调 | `syncQueue.set/remove('food_favorites', id, ...)` |
| `utils/foodStore.js` `pushHistory` | 裸调 | `syncQueue.set('food_history', String(now), ...)` |
| `utils/foodStore.js` `addCustomDish` / `updateCustomDish` / `removeCustomDish` | 裸调 | `syncQueue.set/remove('food_custom', id, ...)` |
| `utils/spotStore.js` `setMark` | 裸调 | `syncQueue.set/remove('spot_marks', id, ...)` |
| `utils/memoryStore.js` / `wardrobeStore.js` / `outfitStore.js` / `routeStore.js` | 已有 `synced` 标记 + `syncPending()` | **不改数据结构**；由 `app.syncNow()` 继续调用各自 `syncPending()` |
| `cloudfunctions/chat` 对话记录 | 服务端消息，不涉及本地队列 | 不改 |
| `utils/cb.js` | — | 不改（`setDoc/removeDoc` 语义保持）；避免 `cb ⇄ syncQueue` 循环依赖 |

> `syncQueue` 单向依赖 `cb`；`syncQueue` 需兼容「云环境未配置」：此时 `set/remove` 不入队（纯本地模式，避免队列无限堆积），返回 `false`。

---

## 3. 模块二：统一同步入口与页面（F3 / F4 / F5 / F6）

### 3.1 `app.js` 改造

```js
// 全局状态
globalData.syncState = { running: false, lastAt: 0, lastOk: null, lastError: '' }

app.syncNow(opts) → Promise<{ ok, pushed, pulled, left, error }>
// 1. 防重入：running 为真则返回进行中的 Promise（或直接返回 { ok:true, skipped:true } 供轮询方）
// 2. cb.ready() 失败/未登录/云未配置 → 记录 lastError，返回 ok:false
// 3. syncQueue.flush()
// 4. 各 store syncPending：wardrobe / outfit / route / memory（并行）
// 5. 全量拉取：travel / diary / wardrobe / outfit / route / memories / foodStore 拉取（并行）
// 6. 写 sync.lastAt = Date.now()、globalData.syncState 更新；返回汇总
```

- 启动流程改为：`ready → migrateLocalToCloud → syncNow()`；`syncPromise` 仍挂在 `globalData`，保持页面现有 `getApp().globalData.syncPromise.then(...)` 兼容。
- 原 `syncFromCloud` 合并进 `syncNow`，保留对 `foodStore` 的拉取入口（`foodStore` 若有独立拉取函数则调用；没有则在 `foodStore` 暴露 `pullCloud()` 或 `ready()`）。
- 网络监听（F5）：`wx.onNetworkStatusChange(res => { if (res.isConnected && syncQueue.count() > 0 && !running) syncNow({ reason: 'network' }) })`，距上次自动补推 < 30 秒则跳过（节流）。

### 3.2 「我的」页同步卡片

**交互**
- 整卡 `bindtap="onTapSync"`。
- 右列：
  - 进行中：`同步中…` + 禁用点击；
  - 空闲且有网络：`›`；
  - 未登录/离线/未配置云：`›`（点击后 Toast 说明原因）。
- 点击后：`wx.showLoading({ title: '同步中' })` → `app.syncNow()` → 隐藏 loading → 刷新卡片；成功 Toast「已同步」，失败 Toast「同步失败：<原因>」。
- 同步中页面不重复触发；`onShow` 只刷新展示，不自动触发同步（避免每次切 tab 打云）。

**状态文案表**（`syncText`，`my.js` 生成）

| 条件 | 主文案 | 右侧 |
|---|---|---|
| `syncState.running` | 同步中… | spinner/禁用 |
| 未登录（`mode = offline/none`） | 未登录，数据仅保存在本机 | › |
| 云环境未配置 | 云端未配置，数据仅保存在本机 | › |
| 离线且有待同步 | 离线 · N 条待同步，联网后自动补推 | › |
| 在线且有待同步 | 已同步 · N 条待补推，点击立即同步 | › |
| 在线、无待同步、有 `lastAt` | 已同步 · 刚刚 / N 分钟前 / 今天 HH:mm / MM-DD HH:mm | › |
| 在线、无待同步、无 `lastAt` 且 `lastOk === false` | 上次同步失败：<原因>，点击重试 | › |
| 首次加载中 | 正在连接… | › |

- 待同步条数来源：`syncQueue.count()`（美食/日记/5A）+ 各 store 未同步条目数（`wardrobe`/`outfit`/`route`/`memory` 若已有 `syncPending` 计数函数则复用，没有则在 `syncNow` 结果里返回 `left` 并缓存）。
- `lastAt` 持久化到 storage `sync.lastAt`，冷启动直接显示。

### 3.3 关联页面微调

- `pages/diary/diary.js` 的 `pullCloud` 保持不变（走 `diaryStore.pullCloud`），但 `onSave` 后可读取 `syncQueue.count()` 决定 toast：「已保存」/「已保存，待同步」。
- `pages/my/privacy` 清本机缓存时**不清** `sync.pending.v1`（由用户级「删除云端数据」连带处理），保持一致见 `docs/mrd-diary-export-and-data-control.md`。

---

## 4. 接口汇总

| 模块 | 接口 | 说明 |
|---|---|---|
| `utils/syncQueue.js` | `set / remove / flush / count / list / clear` | 新增 |
| `app.js` | `syncNow(opts)` | 新增到 App 实例，页面通过 `getApp().syncNow()` 调用 |
| `app.js` | `globalData.syncState` | 新增 |
| `pages/my/my.js` | `onTapSync()` | 新增 |
| Storage | `sync.pending.v1` / `sync.lastAt` | 新增；写清除清单见数据主权文档 |

---

## 5. 里程碑

| 阶段 | 内容 |
|---|---|
| M1 | `utils/syncQueue.js` + 单测（stub `cb` 与 `wx` storage） |
| M2 | 接入 diary / food / spot 写入点 |
| M3 | `app.js` `syncNow` 重构 + 网络监听 + 启动流程 |
| M4 | 我的页卡片交互与文案、toast 细化 |
| M5 | 真机弱网/断网回归 |

---

## 6. 验收要点

- [ ] 断网收藏一道菜 → 我的页显示「离线 · 1 条待同步」→ 恢复网络 → 自动补推 → 文案变「已同步 · 刚刚」，云端 `food_favorites` 有该文档。
- [ ] 断网保存日记 → 恢复网络 → 云端 `diaries` 出现该日期文档且正文一致。
- [ ] 断网先收藏再取消 → 队列仅 1 条 `remove` → 补推后云端无该文档。
- [ ] 断网同一篇日记连续改 3 次 → 队列仅 1 条 `set`，内容为最后一次。
- [ ] 断网下点同步卡片 → Toast 提示离线，不消耗队列。
- [ ] 有网点击卡片 → loading → 完成 toast「已同步」，`sync.lastAt` 更新，冷启动后仍显示相对时间。
- [ ] 云环境 ID 置空（模拟未配置）→ 写入不报错、不入队、文案显示未配置，功能降级为纯本地。
- [ ] 杀进程重开，待同步队列仍在，启动同步后自动补推并清零。
- [ ] 手动同步与启动同步并发触发 → 只跑一轮（防重入生效）。
- [ ] `node --test` 全部通过；`node scripts/check.js` 通过。

---

## 7. 风险

| 风险 | 应对 |
|---|---|
| 队列与已有 `synced/syncPending` 机制并存，语义混淆 | 明确边界：队列只管「被接入的 3 个模块」；其余 4 个 store 保持原机制，仅由 `syncNow` 统一调度 |
| `flush` 时云环境正常但单条数据非法（如文档 id 为空）导致死循环 | 入队前校验 `col/id` 非空；重放 `tries > 5` 后仅手动重试 |
| 队列中日记正文明文落 storage | 与现有 `diary.entries` 同级存储，不新增暴露面；「删除云端数据」流程不清理队列但会成功清空后再清本地业务数据（队列在 flush 成功后自然为空） |
| 启动同步和手动同步同时写 `sync.lastAt` | 只在 `syncNow` 末尾统一写 |
| `cb.ready()` 在弱网下 `whoami` 失败但按已登录继续 | 沿用现有语义；`flush` 失败后保留队列，不视为数据丢失 |

---

## 8. 非目标

- 不做双向冲突合并 UI（仍沿用 `updatedAt` 新者胜）。
- 不做后台定时同步（小程序无后台常驻能力）。
- 不做云端增量拉取/分页优化（当前数据量级不需要）。
- 不改 `chats` 对话记录同步方式。
