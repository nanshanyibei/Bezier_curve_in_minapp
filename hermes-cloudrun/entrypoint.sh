#!/bin/sh
set -e

# Hermes 数据目录（HOME 已在 Dockerfile 指向 /opt/data 持久化挂载）
mkdir -p "$HOME/.hermes"

# 旧版错误 schema（llm: 顶层块）直接作废，重写为正确格式
if [ -f "$HOME/.hermes/config.yaml" ] && grep -q '^llm:' "$HOME/.hermes/config.yaml"; then
  rm -f "$HOME/.hermes/config.yaml"
fi

# 每次启动都重写配置（完全由环境变量派生，杜绝容器内残留旧配置）
if [ -n "$SILICONFLOW_API_KEY" ]; then
  cat > "$HOME/.hermes/config.yaml" <<EOF
model:
  provider: custom
  default: ${HERMES_MODEL:-deepseek-ai/DeepSeek-V4-Flash}
  base_url: https://api.siliconflow.cn/v1
  api_key: ${SILICONFLOW_API_KEY}
  max_tokens: 1024
# 关闭 tirith：它会尝试从 GitHub 下载扫描器，境内不通，白等 10s+
# 关闭 lazy installs：禁止启动时 pip 偷装 edge-tts 等包（境内 pypi 慢，曾吃掉 30s+）
security:
  tirith_enabled: false
  allow_lazy_installs: false
# 精简工具集：去掉 tts/browser/image_gen 等会触发联网下载或无用初始化的
# 保留学习 Agent 核心循环所需的：终端、文件、记忆、技能、待办、会话检索
toolsets:
  - terminal
  - file
  - memory
  - skills
  - todo
  - session_search
EOF
  cat > "$HOME/.hermes/.env" <<EOF
OPENAI_API_KEY=${SILICONFLOW_API_KEY}
OPENAI_BASE_URL=https://api.siliconflow.cn/v1
EOF
  echo "[entrypoint] 已写入 Hermes 模型配置（provider=custom -> SiliconFlow）"
fi

exec gunicorn --bind 0.0.0.0:${PORT:-8080} --workers 1 --threads 8 --timeout 120 app:app
