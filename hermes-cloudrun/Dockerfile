FROM python:3.11-slim

# HOME 指向持久化挂载目录：~/.hermes（配置/记忆/技能/会话）全部落在 /opt/data，重启不丢
ENV HOME=/opt/data \
    PYTHONUNBUFFERED=1 \
    PORT=8080

# 腾讯云内网 PyPI 镜像（构建机在腾讯云，走这个最快最稳；清华镜像对部分包会 403）
RUN pip install --no-cache-dir -i https://mirrors.cloud.tencent.com/pypi/simple/ \
    hermes-agent flask gunicorn

WORKDIR /app
COPY app.py entrypoint.sh /app/
RUN chmod +x /app/entrypoint.sh && mkdir -p /opt/data

EXPOSE 8080
CMD ["/app/entrypoint.sh"]
