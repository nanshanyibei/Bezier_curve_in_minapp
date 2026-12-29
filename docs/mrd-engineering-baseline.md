# MRD：工程基线（仓库清理 / 构建脚本 / 自动校验 / 单测 / 文档）

> 版本 v1.0 · 2026-12-28 · 作者：南山
> 关联现状：`package.json`、`scripts/build.js`、`.gitignore`、`README.md`、`utils/*.js`（纯函数模块）、`pages/my/my.js`（`VERSION`）、`pages/my/privacy/privacy.js`（`VERSION`）

---

## 0. 背景与目标

### 0.1 现状盘点（2026-12-28 实测）

| 项 | 现状 |
|---|---|
| 构建 | `node scripts/build.js prod` 手动敲；未写进 `package.json`。实测通过：17 页、主包 428.0 KB / 上限 1840 KB、分包 569.4 KB、合计 997.4 KB |
| 测试 | `package.json` 的 `test` 是 `echo "... no test specified" && exit 1`；**0 个测试** |
| 静态检查 | 无 lint / 无格式配置；无任何自动校验（JSON、语法、路由完整性） |
| 脚本入口 | `package.json` 无 `scripts`（除 `test`） |
| 仓库卫生 | 跟踪文件 519 个，其中约 145 个为杂项：`scripts/` 下 79 个 `.xxx` 临时/调试产物（`.cov*.json`、`.sel*.json`、`.missing*.json`、`.mgo.json`、`.dbg.js`、`.prune.js`、`.sync.js`、`.compress-one.ps1`、`.commons-cache.json`）、`.tmp-test.js`、`.trae/`（3）、`.trae-html-share-packages/`（1）、`backup/` 43（其中 `cloudbase-export-2026-11-17` 11 个为已废弃旧环境导出）、`.workbuddy/memory` 12 |
| `.gitignore` | 仅 7 行：`node_modules/ dist/ .tmpff/ .DS_Store miniprogram_npm release content/` |
| 版本号 | 三处不一致：`package.json` `1.0.0`、`pages/my/my.js` `1.1.0`、`pages/my/privacy/privacy.js` `1.0.0` |
| README | 过期：未写「今天吃什么」模块、未写 `pages/my/backup`、`tabBar` 描述与实际有偏差（dev 实为 日记/旅行/衣橱/Agent/我的）、云集合只列了 `wardrobe` / `wardrobe_outfits`、目录约定缺 `pages/food` |

### 0.2 目标

- 一条命令跑完「构建 + 校验 + 测试」，不引入任何第三方依赖（Node 内置能力）。
- 仓库只跟踪源码、文档、必要数据与配置；临时产物不再入库，且误提交会被 `.gitignore` 拦住。
- README 与代码一致；版本号单一来源。
- 关键纯函数有可回归的单元测试，改动不靠手点。

### 0.3 成功标准

- `npm run build`、`npm run check`、`npm test` 三条命令在本机全部通过（exit 0）。
- `git status` 干净；`git ls-files` 中不再出现 `scripts/.*`、`.tmp-*`、`.trae*`。
- 人为制造三类错误（页面文件缺失、JSON 语法错误、prod 页面 require AI 模块），`check` 均能失败并指出文件与原因。
- README 目录约定、tabBar、云集合表与实际逐项核对一致。

---

## 1. 功能清单总览

| # | 项目 | 优先级 | 一句话 |
|---|---|---|---|
| E1 | `.gitignore` 补全 + 取消跟踪杂项 | P0 | 清理 145 个杂项中的临时产物 |
| E2 | `package.json` 脚本入口 | P0 | `build` / `check` / `test` |
| E3 | `scripts/check.js` 零依赖自检 | P0 | JSON、JS 语法、页面完整性、prod 隔离、版本一致 |
| E4 | 单元测试（`node --test`） | P0 | 6 个模块、约 25 个用例 |
| E5 | README 更新 | P1 | 模块、云集合、脚本、测试说明 |
| E6 | 版本号单一来源 | P1 | `config.js` 的 `VERSION` + 校验 |
| E7 | 脚本目录规范 | P2 | 临时脚本不入库的约定写入 README |

---

## 2. 模块一：仓库清理（E1 / E7）

### 2.1 `.gitignore` 追加

```gitignore
# 临时与调试产物
.tmp-*
scripts/.*
.screenshots/
.trae/
.trae-html-share-packages/
*.log
```

说明：
- `scripts/.*` 匹配 `scripts/` 下所有点开头临时文件；若后续需要跟踪 `scripts/.gitkeep` 之类，再单独 `!` 例外。
- `content/` 已在现有规则中忽略（5A 内容源不回库），保持不变。

### 2.2 取消跟踪清单（`git rm --cached`，本地文件保留）

| 路径 | 数量 | 处理 | 理由 |
|---|---|---|---|
| `scripts/.*`（点文件） | 79 | 移出跟踪 | 抓取/校验过程的临时选择集、缓存、调试脚本 |
| `.tmp-test.js` | 1 | 移出跟踪 | 一次性调试文件 |
| `.trae/` | 3 | 移出跟踪 | 第三方工具本地配置与计划稿 |
| `.trae-html-share-packages/` | 1 | 移出跟踪 | 分享包 zip |
| `backup/cloudbase-export-2026-11-17/` | 11 | 移出跟踪 | 旧 CloudBase 环境导出，已按 `docs/migrate-to-wxcloud.md` 迁移废弃 |
| `backup/wxcloud-import/` | 32 | **保留跟踪** | 5A 内容导入产物，`docs/5a-content-architecture.md` 明确引用，属可追溯数据 |
| `.workbuddy/memory/` | 12 | **保留跟踪** | 项目工作日志，跨机续接用；不参与构建 |
| `.agents/` | 184 | **保留跟踪**（如确认仅本机 AI 工具使用，可后续整体忽略） | 技能/规则文件，`skills-lock.json` 有引用 |
| `scripts/data/` | 4 | **保留跟踪** | 5A 原始抓取数据（txt/json）与解析脚本，可复现内容生产 |
| `scripts/*.js`（非点开头，如 `gen-*.js`、`upload-*.js`） | — | **保留跟踪** | 内容生产/导入工具链，有文档引用 |

执行后仓库跟踪文件约 519 → 约 424（减 95）。清理动作单独一个 commit，不与其他改动混合。

### 2.3 脚本目录约定（写入 README）

- `scripts/` 顶层只放**可复用的工具脚本**（内容生成、导入、校验、构建），命名无前缀。
- 一次性调试/探索脚本放 `scripts/tmp/`（已被 `.gitignore` 忽略）或本地随手删，不入库。
- 任何运行产物（`.cov*` / `.sel*` / `.missing*` / `*.log`）不入库。

---

## 3. 模块二：脚本入口与自检（E2 / E3）

### 3.1 `package.json`

```json
"scripts": {
  "build": "node scripts/build.js prod",
  "check": "node scripts/check.js",
  "test": "node --test tests/"
}
```

零依赖，不新增 `devDependencies`。

### 3.2 `scripts/check.js` 校验项

| # | 校验 | 规则 | 失败提示 |
|---|---|---|---|
| C1 | JSON 可解析 | 扫描 `app.json` / `project.config.json` / `sitemap.json` / `config.js` 外的全部 `*.json`（排除 `node_modules`、`dist`、`backup`、`.agents`、`.trae*`、`scripts/data`） | 文件路径 + 行列号 |
| C2 | JS 语法 | 对 `pages/**/*.js`、`utils/*.js`、`app.js`、`config.js`、`scripts/*.js` 逐个 `node --check` | 文件 + 首个错误行 |
| C3 | 页面四件套完整 | `app.json` 每个 page（含 `subpackages[].pages` 拼 root）存在 `.js/.json/.wxml/.wxss` 或缺 `.json` 时按规范必需 | 缺哪个文件 |
| C4 | 构建清单一致 | `scripts/build.js` 的 `PROD_PAGES` 中每页都在 `app.json` 的 `pages` 中；`app.json` 的页面除 `assistant` / `insight` 外都在 `PROD_PAGES` 中 | 两边差集 |
| C5 | prod 隔离 | 非 AI 页面 / 非 AI 工具模块不得 `require` `utils/ai.js`、`utils/sse.js`、`utils/agent.js`、`utils/agentTools.js`、`utils/insightPrompt.js`、`utils/insightParse.js`、`utils/markdown.js`（与 `build.js` 的 `DROP_UTILS` 对齐）；且相关 `require` 必须包在 `@dev:begin / @dev:end` 内 | 文件 + 行号 |
| C6 | 版本一致 | `package.json.version` === `utils/version.js` 导出的 `VERSION` === `config.js.VERSION`（见 E6） | 三处当前值 |
| C7 | 存储 key 规范（可选） | 所有 `wx.setStorageSync` 字面量 key 均含 `.` 前缀命名空间（提醒而非报错） | 列出不合规 key |

输出：逐项 `✓ / ✗` + 汇总；有失败时 `process.exit(1)`。`check` 不调用 `build.js`（构建另跑）。

### 3.3 与 `build.js` 的关系

- `build.js` 现有校验（页面文件、关键词、体积门禁）保持不动；
- `check.js` 是在**开发态**提前拦截，避免到构建阶段才发现；
- 可选：`build.js` 的 `FORBIDDEN` 抽到 `scripts/build-rules.js` 供两边复用（非必须，若抽取不得改动正则语义）。

---

## 4. 模块三：单元测试（E4）

### 4.1 方案

- 运行器：Node 内置 `node --test`（本机 Node v22 支持，零依赖）。
- 目录：
  ```
  tests/
    helpers/wx-stub.js        // 内存 storage + 最小 wx 全局桩
    helpers/fake-cb.js        // 可注入失败的 cb 桩
    geoSimplify.test.js
    photoClean.test.js
    insightParse.test.js
    diaryBackup.test.js       // 依赖 E1 文档的 utils/diaryBackup.js
    diaryStore.test.js
    syncQueue.test.js         // 依赖 E2 文档的 utils/syncQueue.js
  ```
- 模块加载：被测模块用 `require` 相对路径；依赖 `wx` 的模块在 `beforeEach` 注入 `global.wx = createWxStub()`，并在 `afterEach` 清理 `require.cache` 中对应条目（确保模块体内存态重置）。
- 依赖 `cb` 的模块（`diaryStore` / `syncQueue`）：加载被测模块前预置 `require.cache[require.resolve('../utils/cb')] = { exports: fakeCb }`，不真正触网。
- 不测试页面（`Page({...})` 依赖运行时），只测 `utils/` 纯逻辑与可注入依赖的 store。

### 4.2 用例清单

| 文件 | 模块 | 用例 | 断言 |
|---|---|---|---|
| `geoSimplify.test.js` | `utils/geoSimplify.js` | 共线点简化 / 闭合环 / 空数组 / 单点 | 点数、面积不变、边界 bbox |
| `photoClean.test.js` | `utils/photoClean.js` | 白平衡像素 / 抠图 mask / 白底合成 | 给定像素数组输出确定值，尺寸不变 |
| `insightParse.test.js` | `utils/insightParse.js` | 正常 JSON / 带 ```json 围栏 / 前后有废话 / 截断 / 非 JSON | 解析成功结构齐全；失败返回兜底结构不抛错 |
| `diaryBackup.test.js` | `utils/diaryBackup.js` | md 生成顺序与格式 / JSON 备份结构 / 校验非法输入 / 合并新者胜 / 重复导入幂等 / 无效条目计数 | 与 6.1 验收一致 |
| `diaryStore.test.js` | `utils/diaryStore.js` | 保存 upsert / 空内容删除 / `pullCloud` 新者胜 / 合并保持本地更新项 | 条目数、updatedAt、是否调用 cb |
| `syncQueue.test.js` | `utils/syncQueue.js` | 成功直推不入队 / 失败入队 / flush 成功清空 / 同文档覆盖合并 / remove 覆盖 set / 队列上限 200 / 未配置云环境不入队 / 并发 flush 只跑一轮 | 队列内容、cb 调用次数、返回值 |

### 4.3 运行

```bash
npm test                    # node --test tests/
node --test tests/geoSimplify.test.js   # 单文件
```

---

## 5. 模块四：版本号与文档（E5 / E6）

### 5.1 版本单一来源（E6）

- 新增 `utils/version.js`：
  ```js
  module.exports = { VERSION: '1.2.0' };
  ```
  （`1.2.0` 为本次三个需求合入后的版本；本次三个 MRD 若分批发布，按 1.2.0 / 1.2.1 / 1.3.0 递增。）
- `pages/my/my.js`、`pages/my/privacy/privacy.js` 改为 `require('../../utils/version')`；`package.json.version` 同步。
- `scripts/check.js` C6 校验三处一致（`config.js` 不放版本，避免与 `utils/version.js` 重复；以 `utils/version.js` + `package.json` 两处为准）。
- `build.js` 输出首行打印版本号，便于确认上传的是哪版。

### 5.2 README 更新（E5）

| 章节 | 更新内容 |
|---|---|
| 双环境表 | 保持；补充 prod tabBar 实际为「日记 / 旅行 / 衣橱 / 我的」4 项，dev 为 5 项（含 Agent） |
| 目录约定 | 补 `pages/food`（主页面 / 详情 / 收藏 / 历史 / 自定义编辑）、`pages/my/backup`、`utils/wipe.js`、`utils/syncQueue.js`、`utils/diaryBackup.js`、`utils/version.js` |
| 新增「云开发集合」 | 全量列出：`diaries`、`marks`、`memories`、`routes`、`spot_marks`、`wardrobe`、`wardrobe_outfits`、`food_favorites`、`food_history`、`food_custom`、`chats`、`attractions`（公共只读）、`attraction_details`（公共只读），并标注各自权限 |
| 新增「工程脚本」 | `npm run build` / `npm run check` / `npm test` 三条命令与各自做什么 |
| 新增「测试」 | `tests/` 目录说明、如何加一个用例、哪些模块适合单测（纯函数优先） |
| 仓库约定 | `scripts/` 命名约定（见 2.3）；临时产物不入库 |

---

## 6. 里程碑

| 阶段 | 内容 |
|---|---|
| M1 | `.gitignore` + `git rm --cached` 清理 commit |
| M2 | `package.json` 脚本 + `scripts/check.js` |
| M3 | `tests/helpers` + 现有纯函数测试（geoSimplify / photoClean / insightParse） |
| M4 | `utils/version.js` + 两处引用替换 + `check` C6 |
| M5 | README 更新 + 全量跑一遍 `build` / `check` / `test` |

> 依赖关系：`diaryBackup.test.js` 随日记导出 MRD 一并交付；`syncQueue.test.js` 随同步可靠性 MRD 一并交付；本 MRD 只负责测试框架、helpers 与现有模块用例。README 中涉及新模块的描述在对应 MRD 完成后回填。

---

## 7. 验收要点

- [ ] `git ls-files` 中无 `scripts/.*`、`.tmp-*`、`.trae*`、`backup/cloudbase-export-*`；`backup/wxcloud-import`、`scripts/data`、`.workbuddy/memory` 仍在跟踪。
- [ ] 新产生 `scripts/.foo.json` 与 `.tmp-x.js` 不再出现在 `git status`。
- [ ] `npm run check` 通过；人为删掉一个页面 `.wxss` → 失败并提示缺失文件；人为在 prod 页面加 `require('../../utils/ai')` 且不在 dev 块内 → 失败并给行号；把 `version.js` 改错 → 失败并列出不一致值。
- [ ] `npm test` 通过，用例数 ≥ 25，单文件可独立运行。
- [ ] `npm run build` 通过，主包体积 ≤ 1840 KB，首行打印版本号。
- [ ] README 中云集合表、tabBar 描述、目录约定与实际代码逐项核对一致。
- [ ] 三处版本号统一为同一值。

---

## 8. 风险

| 风险 | 应对 |
|---|---|
| `git rm --cached` 误删需保留文件 | 逐类执行；执行前 `git status` 留底，单个 commit 可回滚 |
| `node --check` 对 ESM / 特殊语法误报 | 项目全部 CommonJS，已确认；若 scripts 引入 ESM 再改为 `--input-type` 判断 |
| `require.cache` 预置 stub 方式对模块加载顺序敏感 | `helpers/fake-cb.js` 统一提供 `installFakeCb()`，先装桩再 require 被测模块；每个测试文件独立进程（`node --test` 默认按文件隔离） |
| 测试依赖尚未实现的 `diaryBackup` / `syncQueue` | 按里程碑分批合入，未实现前对应测试文件不提交 |
| 清理后 `.agents/` 184 个文件仍较大 | 保留；如确认仅本机 AI 工具用，后续单独评估整体忽略 |

---

## 9. 非目标

- 不引入 ESLint / Prettier / TypeScript / CI 流水线（当前个人项目规模，零依赖自检优先）。
- 不拆 `pages/travel/travel.js`（1093 行）——另行评估。
- 不改动 `build.js` 的白名单与关键词校验口径。
- 不做页面层自动化测试（小程序无官方 e2e）。
- 不迁移 `scripts/data`、`backup/wxcloud-import` 的存放位置。
