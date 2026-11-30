# Hermes 云托管部署说明（服务：flask-7upk / 环境：prod-d6gpein6d14e3d039）

## 一、部署步骤（控制台操作）

1. **服务设置 → 持久化存储（关键，先做）**
   服务列表 → flask-7upk → 服务设置 → 编辑 → "持久化存储"→ 添加挂载：
   - 容器内路径：`/opt/data`（来源路径留空 = 挂整个存储）
   - 保存会重启实例，正常现象。
   - 不挂的话：容器一重建，Hermes 的配置、记忆、技能、会话全部归零。

2. **服务设置 → 环境变量**，添加（加密存储，不进代码，密钥自行到硅基流动控制台获取）：
   ```
   SILICONFLOW_API_KEY = <你的硅基流动 API Key>
   HERMES_MODEL        = <模型 ID>
   ```

3. **部署发布 → 本地代码上传**
   把 `hermes-cloudrun/` 目录压缩成 zip（Dockerfile、app.py、entrypoint.sh 必须在压缩包根目录），选择该 zip 上传部署。首次构建约 3~5 分钟（装 hermes-agent）。

4. **实例规格**（服务设置）：建议 1C2G。最小实例数：
   - 0 = 没请求就停，省钱，但第一条消息要冷启动 30s+
   - 1 = 常驻，响应快，持续计费。学习期建议先 1，嫌贵改回 0。

## 二、验证

- 控制台"云端调试"可进容器终端，跑：
  ```
  hermes doctor        # 检查依赖与配置
  hermes chat --query "你好" --quiet    # 验证模型连通
  ```
- 若 `hermes doctor` 提示 provider 配置无效（字段名随版本可能变化），在云端调试里跑一次 `hermes model`，选"自定义 OpenAI 兼容端点"，填：
  - base_url：`https://api.siliconflow.cn/v1`
  - key：你的 SILICONFLOW_API_KEY
  - model：`deepseek-ai/DeepSeek-V4-Flash`
  配置写入 /opt/data 后持久化，一次就好。

## 三、小程序调用（已写好，见 pages/assistant/，tab 名「Agent」）

- `wx.cloud.callContainer`，env=`prod-d6gpein6d14e3d039`，header `X-WX-SERVICE: flask-7upk`
- 项目 appid 为 wx5bf7979372d41257（与环境同号，直连无需授权）
- 前提：小程序管理后台把基础库最低版本设为 ≥ 2.23.0（两处：设置→功能设置；开发者工具详情里也要确认）

## 四、接口约定（app.py）

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | /healthz | 健康检查 |
| POST | /chat | `{message}` → `{code:0, reply, elapsedMs}`；非 0 为失败 |
| POST | /reset | 回到新会话（清服务端 continue 状态） |

多轮对话由网关自动 `--continue` 维持；`/chat` 超时上限 55s（callContainer 限 60s）。
Hermes 复杂任务跑工具链容易超时——学习期先问短问题；要跑长任务，后续可把网关改成"任务 ID + 轮询"异步模式。

## 五、常见错误

- `-601034 没有权限`：appid 和环境不属于同一小程序 → 确认 project.config.json 已用 wx19971a62016469bf
- 返回 504：冷启动或工具链太久 → 最小实例数改 1 / 问题问短点
- 回复为空且 stderr 有 python 报错：看"运行日志"，多半是 hermes-agent 版本配置字段变了，按"验证"一节用云端调试修
