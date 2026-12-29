# Bezier_curve_in_minapp

使用贝塞尔曲线精确还原设计稿，使用纯css模拟微信小程序原生swiper组件部分功能。

同时作为个人工作台小程序：日记、旅行足迹。

## 双环境

小程序个人主体无法申请「深度合成 - AI 问答」类目，因此拆成两套产物：

| 环境 | 位置 | 能力 | 用途 |
|---|---|---|---|
| dev | 仓库根目录 | 全功能，含 AI 问答 / 日记分析 | 日常开发、真机调试、自用 |
| prod | `dist/prod`（构建生成） | 纯本地工具，无任何 AI 代码 | 提审上线 |

### 日常开发

微信开发者工具直接打开仓库根目录，无需构建。

### 生成生产包

```bash
node scripts/build.js prod
```

构建会：
1. 按白名单拷贝到 `dist/prod`
2. 剔除 AI 页面（`pages/assistant`、`pages/insight`）与工具模块（`utils/ai.js`、`sse.js`、`insightPrompt.js`、`insightParse.js`）
3. 剥离所有 `@dev:begin` / `@dev:end` 标记块（含日记 AI 分析入口、旅行页「AI 补充」入口）
4. 重写 `app.json` 的 `pages`，并把 tabBar 裁成日记 / 旅行 / 衣橱 / 我的
5. 残留关键词校验（AI 字样、模型服务商等），命中即构建失败

然后：开发者工具 → 导入项目 → 选 `dist/prod` → 上传。

### 云开发集合

在微信开发者工具「云开发 → 数据库」中创建以下集合，权限均为「仅创建者可读写」：

| 集合 | 所属模块 |
|---|---|
| `diaries` | 日记 |
| `marks` | 旅行足迹 |
| `memories` | 城市回忆（含云存储照片 fileID） |
| `routes` | 旅行路线 |
| `spot_marks` | 5A 景区标记 |
| `wardrobe` / `wardrobe_outfits` | 衣橱 / 搭配 |
| `food_favorites` / `food_history` / `food_custom` | 今天吃什么：收藏 / 历史 / 自定义菜品 |
| `chats` | 对话记录 |

另有 `attractions`、`attraction_details` 为公共只读内容（权限「所有用户可读」），不属于用户数据，删除个人数据时不会清空。

未创建集合时，对应功能仍可正常使用，只是数据仅保存在本机。「我的 → 隐私保护指引 → 清除本机全部数据」可一键清本机缓存或删除云端全部个人数据（清单维护在 `utils/wipe.js`）。

### 只改线上（不碰 AI）的代码标记规则

需要区分环境的片段用注释包裹，构建时整块删除：

```html
<!-- @dev:begin -->
<view>只在开发版显示的模块</view>
<!-- @dev:end -->
```

```js
/* @dev:begin */
onDevOnly() {}
/* @dev:end */
```

## 目录约定

- 底部 5 tab：日记 / 旅行 / 衣橱 / 对话 / 我的，启动页为日记
- `pages/diary` 日记（本地 + 云端同步，AI 分析入口在 dev 包）
- `pages/assistant` AI 对话（dev 包，仅体验版自用）
- `pages/insight` 日记 AI 分析（dev 包，仅体验版自用）
- `pages/travel` 旅行足迹地图（canvas + 行政区划边界），含清单 `list`、回忆册 `memory`
- `pages/travel/list` 足迹清单（省级分组、覆盖率、点条目回地图定位）
- `pages/travel/memory` 城市回忆册 + 编辑页（一城多条、文字/照片/日期，照片存本地永久路径并异步上云换 fileID，失败降级本地展示）
- `pages/travel/spot` 5A 景区详情（骨架随包 + 内容走云端 `attraction_details`，去过/想去记在 `spot_marks`，见 `docs/5a-content-architecture.md`）
- `pages/wardrobe` 电子衣橱（衣物增删改、分类/季节筛选；照片可在本地做白平衡、白底方图与纯色背景抠图；顶部可切换「衣物 / 搭配」；数据存本地 `wardrobe.items` 与云端 `wardrobe` 集合）
- `pages/wardrobe/outfit` 新建搭配（上装/下装/鞋必选，包可选 1 件、配饰最多 2 件；本地 Canvas 生成 800×800 白底搭配图，数据存本地 `wardrobe.outfits` 与云端 `wardrobe_outfits` 集合）
- `pages/wardrobe/outfit/detail` 搭配详情（大图、衣物快照、删除）
- `pages/food` 今天吃什么（随机抽菜、详情、收藏、历史、自定义菜品，入口在我的页）
- `pages/my` 我的（数据概览、数据备份与恢复、隐私指引）
- `pages/my/backup` 数据备份与恢复（日记导出 Markdown / JSON 备份 / 从 JSON 恢复，纯本地能力，prod 可用）
- `tests/` 单元测试（`npm test`，Node 内置 test runner，零依赖）
