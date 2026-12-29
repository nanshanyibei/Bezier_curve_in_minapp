# MRD：日记导出/恢复 与 数据删除闭环

> 版本 v1.0 · 2026-12-28 · 作者：南山
> 关联现状：`pages/diary`（日记）、`utils/diaryStore.js`、`utils/cb.js`（`clearCollection` / `deleteFiles`）、`pages/my/privacy`、`pages/my`、`scripts/build.js`（`PROD_PAGES` 白名单）

---

## 0. 背景与目标

### 0.1 现状问题

| # | 问题 | 代码依据 |
|---|---|---|
| 1 | 日记只能在小程序里看，无任何导出通道。Obsidian 用户写的内容出不来 | `pages/diary` 仅「保存 / 删除 / 列表」，全文无导出入口 |
| 2 | 「删除云端数据」漏了 6 个数据域：城市回忆、路线、5A 标记、美食收藏/历史/自定义 | `pages/my/privacy/privacy.js` 的 `clearCloud()` 仅清 `diaries` / `marks` / `wardrobe` / `wardrobe_outfits` / `chats` |
| 3 | 云端回忆照片（云存储 fileID）不随集合删除一起清 | `clearCloud()` 只删数据库文档，未调 `cb.deleteFiles` |
| 4 | 「清除本机缓存」漏了 4 个本地 key：`travel.memories`、`travel.routes`、`travel.spotMarks`、美食三键 | `clearLocal()` 仅删 `diary.entries` / `travel.marks` / `wardrobe.items` / `wardrobe.outfits` / `chat.*` |
| 5 | 隐私指引文案与实际能力不一致：未提路线、回忆内容、5A 标记、今天吃什么数据 | `pages/my/privacy/privacy.wxml` |

### 0.2 目标

- **数据出得来**：一键把日记导出为 Obsidian 可直接放入 vault 的 Markdown，或导出结构化 JSON 备份，并支持从 JSON 恢复。
- **数据删得干净**：云端 / 本地删除覆盖全部数据域（含云存储照片），清单单一来源维护，新增模块不会漏。
- **文案对得上**：隐私页如实列出全部数据类型与删除方式。

### 0.3 成功标准

- 导出全部日记（≥100 篇）生成 `.md` 文件，转发到电脑后可直接丢入 Obsidian vault，中文、换行、标点无损。
- 导出 JSON 后清空数据，再用同一份 JSON 恢复，条目数与正文逐字一致。
- 点击「删除云端数据」后，11 个集合 + 云存储回忆照片全部为空；「清除本机缓存」后上述 2 节所列本地 key 全部不存在，种子缓存可保留。
- 以上能力全部在 **prod 包**可用（不依赖任何 AI 代码）。

---

## 1. 功能清单总览

| # | 功能 | 优先级 | 一句话 |
|---|---|---|---|
| F1 | 导出全部日记为 Markdown | P0 | 生成单个 `.md`，按时间线分节，Obsidian 友好 |
| F2 | 导出 JSON 备份 | P0 | 含 `date / text / updatedAt`，用于精确恢复 |
| F3 | 从 JSON 备份恢复 | P0 | 选聊天文件 → 合并（`updatedAt` 新者胜）→ 推云 |
| F4 | 数据删除闭环（云端） | P0 | 全集合 + 云存储照片，返回明细报告 |
| F5 | 数据删除闭环（本机） | P0 | 全本地 key 清单，单一来源 |
| F6 | 隐私页文案对齐 | P1 | 数据类型、存储位置、删除方式与实际一致 |
| F7 | 单篇日记快速导出 | P2 | 日记页当前日期导出为单篇 md（MVP 不做） |

---

## 2. 模块一：日记导出与恢复

### 2.1 入口与页面

新建页面 `pages/my/backup/backup`：「我的」页新增卡片「数据备份与恢复」→ 跳转。

```
pages/my/backup/backup
├─ 概览：日记 N 篇 · M 字 · 上次导出/恢复时间
├─ [导出全部 Markdown]   次级说明：生成单个 md 文件，可转发到电脑放入 Obsidian
├─ [导出 JSON 备份]      次级说明：用于本小程序恢复，也可自行留存
├─ [从 JSON 恢复]        次级说明：按更新时间合并，不会覆盖更新的内容
└─ 说明区：导出文件只生成在手机本机，不上传任何服务器
```

- 页面全部本地逻辑，**无 AI、无网络依赖**（恢复时推云走既有 `cb`，失败由同步队列兜底，见 `docs/mrd-sync-reliability.md`）。
- 入口卡片在 dev / prod 都显示。

### 2.2 导出全部 Markdown（F1）

**文件命名**：`diary-2026-12-28.md`（导出日期）。

**格式**（按 `date` 升序，时间线阅读）：

```markdown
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

规则：
- 每篇正文**原样保留**（不转义、不折行，用户写 markdown 语法照常生效）。
- 日期标题用 `## YYYY-MM-DD · 周X`，篇与篇之间空一行；不用 `---` 分隔（避免与 Obsidian 的 frontmatter / 分割线冲突）。
- 无日记时按钮置灰并提示「还没有日记」。
- 内容过大（估算 > 5MB，约 250 万字）时仍允许导出，但给出 Toast「文件较大，分享可能较慢」。

### 2.3 导出 JSON 备份（F2）

```json
{
  "app": "bezier-workbench",
  "type": "diary-backup",
  "version": 1,
  "exportedAt": 1798531200000,
  "count": 128,
  "entries": [
    { "date": "2026-12-28", "text": "……", "updatedAt": 1798531200000 }
  ]
}
```

- 文件名：`diary-backup-2026-12-28.json`，缩进 2 空格，UTF-8。
- 只导出非空日记；字段与 `diary.entries` 一致，可直接用于恢复。

### 2.4 从 JSON 恢复（F3）

1. 点击「从 JSON 恢复」→ `wx.chooseMessageFile({ count: 1, type: 'file', extension: ['json'] })`（从微信聊天选文件，如文件传输助手）。
2. 读取并校验：`app === 'bezier-workbench' && type === 'diary-backup' && Array.isArray(entries)`；不合法直接提示「不是本小程序导出的备份文件」，不写入任何数据。
3. 逐条校验：`date` 匹配 `^\d{4}-\d{2}-\d{2}$`、`text` 为非空字符串；无效条目跳过并计数。
4. 合并（**新者胜**）：与本地同日期条目比较 `updatedAt`，备份更新才覆盖；本地更新或相同则跳过。
5. 写入本地（一次 `saveAll`），再对新增/更新的条目异步推云端（复用 `cb.setDoc('diaries', ...)`）。
6. 结果弹窗：`恢复 X 篇，跳过 Y 篇（本地更新），忽略 Z 条（无效）`。

约束：
- 单选、单文件；超过 5MB 拒绝并提示「文件过大，请拆分或改用导出文件核对」。
- 恢复为**增量合并**，不做「清空后覆盖」；如需彻底重来，用户先自行执行删除本机/云端数据。
- 重复恢复同一文件幂等（第二次全部跳过）。

### 2.5 交互与异常

| 场景 | 表现 |
|---|---|
| 分享 API 不可用（PC 微信 / 基础库 < 2.16.1 / 开发者工具） | 降级：把导出内容写入剪贴板，Toast「已复制到剪贴板，可粘贴保存」；JSON 同理 |
| `shareFileMessage` 用户取消 | 静默，无提示 |
| 写文件失败（存储满等） | Toast「导出失败：存储空间不足」 |
| 恢复时文件读取/解析失败 | Toast「文件无法解析」，不写数据 |
| 导出/恢复成功 | 更新 `backup.lastExportAt` / `backup.lastRestoreAt`，页面概览即时刷新 |

### 2.6 技术方案要点

- 新增纯函数模块 `utils/diaryBackup.js`（便于单测，不碰 `wx`）：
  - `buildMarkdown(entries, exportedAt)` → string
  - `buildBackup(entries, exportedAt)` → object
  - `validateBackup(obj)` → `{ ok, reason }`
  - `mergeEntries(localEntries, backupEntries)` → `{ entries, added, updated, skipped, invalid }`
- IO 封装在页面层或 `utils/diaryBackup.js` 的薄壳里（`writeAndShare(fileName, content)`）：
  - 路径 `${wx.env.USER_DATA_PATH}/export/<fileName>`，`mkdir({ recursive: true })` 后 `writeFile({ encoding: 'utf8' })`
  - `wx.shareFileMessage({ filePath, fileName })`，`fail` 回调里按 errMsg 区分「取消」与「不支持」
- 日期星期计算：`new Date(y, m - 1, d).getDay()` → `['周日','周一',…]`，注意 iOS 不解析 `YYYY-MM-DD` 带连字符（用 `new Date(y, m-1, d)` 构造）。
- `scripts/build.js`：`PROD_PAGES` 追加 `pages/my/backup/backup`；`app.json` 同步追加；不涉及 dev 标记。

---

## 3. 模块二：数据删除闭环

### 3.1 全量清单（单一来源）

新建 `utils/wipe.js`，集中声明下列清单，`clearLocal` / `clearCloud` 都只读这里。

**云端集合（`wipeCloud` 范围）**

| 集合 | 来源模块 | 现状 `clearCloud` | 目标 |
|---|---|---|---|
| `diaries` | 日记 | ✅ | ✅ |
| `marks` | 旅行足迹 | ✅ | ✅ |
| `memories` | 城市回忆 | ❌ | ✅ |
| `routes` | 路线 | ❌ | ✅ |
| `spot_marks` | 5A 景区标记 | ❌ | ✅ |
| `wardrobe` | 衣橱衣物 | ✅ | ✅ |
| `wardrobe_outfits` | 搭配 | ✅ | ✅ |
| `food_favorites` | 美食收藏 | ❌ | ✅ |
| `food_history` | 美食历史 | ❌ | ✅ |
| `food_custom` | 自定义菜品 | ❌ | ✅ |
| `chats` | 对话记录 | ✅ | ✅ |
| 云存储 `memories` 照片 | 回忆照片 fileID | ❌ | ✅ `cb.deleteFiles` |
| `attractions` / `attraction_details` | 公共只读内容 | — | **不删**（非用户数据） |

**本地 Storage key**

| key | 来源 | 现状 `clearLocal` | 目标 |
|---|---|---|---|
| `diary.entries` | 日记 | ✅ | ✅ |
| `travel.marks` | 足迹 | ✅ | ✅ |
| `travel.memories` | 回忆 | ❌ | ✅ |
| `travel.routes` | 路线 | ❌ | ✅ |
| `travel.spotMarks` | 5A 标记 | ❌ | ✅ |
| `wardrobe.items` | 衣物 | ✅ | ✅ |
| `wardrobe.outfits` | 搭配 | ✅ | ✅ |
| `food.favorites` / `food.history` / `food.custom_dishes` | 美食用户数据 | ❌ | ✅ |
| `chat.messages` / `chat.updatedAt` | 对话 | ✅ | ✅ |
| `food.seed.cache` | 预置菜缓存 | — | 保留（可再拉） |
| `travel.userKey` / `cb.openid` / `sync.lastAt` / `backup.lastExportAt` | 身份与元信息 | — | 保留 |

### 3.2 功能需求

**F4 删除云端数据**
- 保留两档选择（`wx.showActionSheet`）：
  1. `清除本机缓存（云端保留）`
  2. `删除云端数据（彻底删除）`
- 选择「删除云端数据」后：
  1. 第一个弹窗列出将删除的类别 + 醒目提示「建议先导出 JSON 备份」，按钮：「取消」/「先导出备份」（跳备份页）/「继续删除」；
  2. 第二个弹窗二次确认：「永久删除后无法恢复，确定删除？」确认色 `#ef7d7d`；
  3. loading「正在删除…」→ 执行 `wipeCloud()`；
  4. 全部成功 → 清本地对应 key → Toast「已删除云端数据」；部分失败 → 不清理本地，弹窗列出失败的集合名，Toast「部分数据删除失败，请检查网络后重试」。
- `wipeCloud()` 流程：
  1. `cb.ready()`；未配置云环境（`cb.envConfigured()` 为假）→ 返回 `{ ok: false, reason: 'no-cloud' }`，提示「云端未配置」。
  2. 收集本机回忆中的全部 `fileID` → `cb.deleteFiles(ids)`（失败不阻断，记入 `failedFiles`）。
  3. 逐集合 `cb.clearCollection(name)`，汇总 `{ name, deleted, failed }`；`-1` 视为失败。
  4. 返回 `{ ok, collections: [...], failedFiles }`。
- 幂等：重复执行不报错。

**F5 清除本机缓存**
- 删除上表全部目标 key（`wx.removeStorageSync` 逐 key，忽略不存在）；
- 完成后提示「已清除本机缓存，云端数据保留，下次自动同步」；
- 同步清理内存缓存：`foodStore` 的 `_customDishes`、`_seedDishes`（可提供 `foodStore.resetMemory()`，或直接依赖下次冷启动；MVP 允许后者，但页面文案不得暗示「立刻可重拉」）。
- **不删** `sync.pending`（未同步的本地改动在云端保留前提下不应丢失；由同步逻辑决定）。

**F6 隐私页文案对齐**
- 「我们收集什么」补：路线、城市回忆文字与照片、5A 景区标记、今天吃什么（收藏/历史/自定义菜品）。
- 「你的控制权」改为与实现一致：可删除单条内容、可在「我的 → 隐私保护指引」清除本机缓存或删除云端全部数据（含回忆照片）、卸载小程序清除本机缓存。
- 更新日期同步为本次发布日。

### 3.3 接口（`utils/wipe.js`）

```js
module.exports = {
  CLOUD_COLLECTIONS,  // ['diaries', 'marks', 'memories', 'routes', 'spot_marks',
                      //  'wardrobe', 'wardrobe_outfits', 'food_favorites',
                      //  'food_history', 'food_custom', 'chats']
  STORAGE_KEYS,       // 上表全部目标本地 key
  wipeLocal(),        // → { removed: [key...] }
  wipeCloud(),        // → Promise<{ ok, collections:[{name,deleted,ok}], photos:{deleted,failed}, reason? }>
  collectMemoryFileIds() // 从本机 travel.memories 收集 fileID（去重、去空）
};
```

`pages/my/privacy/privacy.js` 改为调用 `wipe.wipeLocal()` / `wipe.wipeCloud()`，删除原有分散的 key 列表。

---

## 4. 页面与构建变更

| 文件 | 变更 |
|---|---|
| `pages/my/backup/backup.{js,json,wxml,wxss}` | 新增 |
| `pages/my/my.wxml` / `my.js` | 新增卡片「数据备份与恢复」 |
| `app.json` | `pages` 追加 `pages/my/backup/backup` |
| `scripts/build.js` | `PROD_PAGES` 追加同上 |
| `pages/my/privacy/*` | 改调 `wipe.js` + 文案更新 |
| `utils/wipe.js` | 新增 |
| `utils/diaryBackup.js` | 新增 |
| `README.md` | 目录约定补备份页与新云集合 |

关键词校验：`FORBIDDEN` 无需调整；新页面不含 `AI` / 模型相关字样。

---

## 5. 里程碑

| 阶段 | 内容 |
|---|---|
| M1 | `utils/diaryBackup.js` 纯函数 + 单测 |
| M2 | 备份页 + 导出/恢复 IO + 分享降级 |
| M3 | `utils/wipe.js` + 隐私页改造 + 文案 |
| M4 | 构建白名单、README、真机回归（iOS / Android 各一次） |

---

## 6. 验收要点

- [ ] 写 3 篇日记（含多段落、中文标点、emoji、`#标签`、`**加粗**`）→ 导出 md → 转发到电脑 → Obsidian 打开，格式正确，无乱码，顺序为时间线升序。
- [ ] 导出 JSON → 删除云端与本机 → 从聊天选该 JSON 恢复 → 篇数、正文、日期完全一致；云端集合 `diaries` 恢复后有对应文档。
- [ ] 再次导入同一 JSON → 0 新增、0 更新、全部跳过。
- [ ] 选一个非备份 JSON（任意文件）→ 提示不是备份文件，本地/云端无变化。
- [ ] 断网时恢复 → 本地立即恢复成功，`sync.pending` 出现日记条目（依赖同步队列），恢复网络后自动补推。
- [ ] 分别在收藏美食、建路线、写回忆（带照片）、标 5A 后执行「删除云端数据」→ 11 集合 + 对应云存储照片均清空；`attractions` 不受影响。
- [ ] 清本机缓存后，10 个业务本地 key 不存在，`food.seed.cache` / `travel.userKey` 保留。
- [ ] 删除过程中断网 → 提示失败集合名，本地不被清空。
- [ ] `node scripts/build.js prod` 通过，主包体积增量 < 20KB。
- [ ] 隐私页文案无遗漏类别。

---

## 7. 风险

| 风险 | 应对 |
|---|---|
| `wx.shareFileMessage` 在部分机型/版本不可用 | 先 `wx.canIUse('shareFileMessage')` 判断，失败统一走剪贴板降级 |
| `wx.chooseMessageFile` 仅能从聊天选文件（不能选手机本地文件） | 说明文案写清「先发到文件传输助手再选」 |
| 删除集合逐条 remove，数据量大时超时 | 单集合串行 + 单条失败捕获；返回明细，允许重试；回忆照片删除失败单独列出 |
| `clearCollection` 仅删当前用户（`_openid` 隔离） | 符合「仅创建者可读写」权限，无需改动 |
| JSON 恢复把坏数据写进本地 | 全量校验通过才写入；日期格式 + 非空文本双重过滤 |

---

## 8. 非目标

- 不做 md 反向导入（Markdown → 日记）。
- 不做按年/按标签批量导出、不做 zip 打包。
- 不做自动定时云备份、不做加密备份包。
- 不做数据导出到邮箱等外部服务。
