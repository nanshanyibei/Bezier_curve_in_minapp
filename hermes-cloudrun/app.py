"""微信云托管网关：把 Hermes Agent 的 CLI 包装成 HTTP API 供小程序调用。

异步任务模式（绕开平台网关/ callContainer 的 60s 上限）：
  GET  /healthz            健康检查
  GET  /diag               诊断：hermes --version + 一次真实一句话对话
  POST /chat               {message} -> {code:0, jobId}  立即返回任务 ID
  GET  /chat/result?jobId= {code:0, status: running|done|error|timeout, reply?, error?, elapsedMs?}
  POST /reset              清空服务端会话状态（下次 /chat 从新会话开始）

多轮对话：首次 /chat 正常执行；之后自动带 --continue 恢复最近会话。
单实例 + 进程锁保证会话不串。POST /reset 可回到新会话。
"""
import os
import subprocess
import threading
import time
import uuid

from flask import Flask, Response, jsonify, request

app = Flask(__name__)

HERMES_BIN = os.environ.get("HERMES_BIN", "hermes")
CHAT_TIMEOUT_S = float(os.environ.get("CHAT_TIMEOUT_S", "110"))  # 异步模式下可放宽
ALLOW_YOLO = os.environ.get("HERMES_YOLO", "1") == "1"           # 容器内隔离，跳过危险命令审批
MAX_JOBS = 20  # 内存里最多保留的任务记录数

# 进程内状态（单实例部署，不会跨副本）
_lock = threading.Lock()      # 串行化 hermes 子进程调用（会话不能并发）
_jobs = {}                    # job_id -> dict(status, reply, error, startedAt)
_has_session = False


def _tail(data, n=1200):
    """TimeoutExpired 里的 partial output 可能是 bytes 也可能是 str，统一处理"""
    if data is None:
        return ""
    if isinstance(data, bytes):
        data = data.decode("utf-8", errors="replace")
    return data.strip()[-n:]


def _build_cmd(message: str, use_continue: bool) -> list:
    # 模型由 entrypoint 写入的 config.yaml (model.default) 决定，不在命令行覆盖
    cmd = [HERMES_BIN, "chat", "--query", message, "--quiet"]
    if use_continue:
        cmd.append("--continue")
    if ALLOW_YOLO:
        cmd.append("--yolo")
    return cmd


def _run(cmd: list, timeout: float):
    # stdin=DEVNULL：防止 hermes 启动后等待交互输入导致永久挂起
    return subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                          stdin=subprocess.DEVNULL)


@app.get("/healthz")
def healthz():
    return jsonify(ok=True)


@app.get("/")
def root():
    # 平台健康检查默认探测根路径，/ 返回 200 避免控制台状态卡在「服务启动中」
    return jsonify(ok=True, service="hermes-gateway")


@app.get("/diag")
def diag():
    """无终端环境的诊断口：版本 + 一次真实的一句话对话（总时长需 < 平台网关 60s）"""
    t_v = float(os.environ.get("DIAG_VERSION_TMO", "8"))
    t_chat = float(os.environ.get("DIAG_CHAT_TMO", "45"))
    parts = []
    tests = (
        ("version", [HERMES_BIN, "--version"], t_v),
        ("chat-once", _build_cmd("只回复两个字：成功", False) + ["-v"], t_chat),
    )
    for label, cmd, tmo in tests:
        try:
            p = _run(cmd, tmo)
            parts.append("### %s\nexit=%s\n-- stdout --\n%s\n-- stderr --\n%s"
                         % (label, p.returncode, (p.stdout or "").strip()[-3000:], (p.stderr or "").strip()[-3000:]))
        except subprocess.TimeoutExpired as e:
            parts.append("### %s TIMEOUT(%ss)\n-- stdout --\n%s\n-- stderr --\n%s"
                         % (label, tmo, _tail(e.stdout, 3000), _tail(e.stderr, 3000)))
        except FileNotFoundError:
            parts.append("### %s: hermes 命令不存在" % label)
    return Response("\n\n".join(parts), mimetype="text/plain")


def _worker(job_id: str, message: str):
    """后台线程：执行 hermes 子进程并把结果写回 _jobs"""
    global _has_session
    job = _jobs[job_id]
    started = time.time()
    with _lock:
        use_continue = _has_session
        app.logger.info("[job %s] start: %r (continue=%s)", job_id, message[:80], use_continue)
        try:
            p = _run(_build_cmd(message, use_continue), CHAT_TIMEOUT_S)
        except subprocess.TimeoutExpired as e:
            detail = _tail(e.stdout) or _tail(e.stderr)
            app.logger.warning("[job %s] timeout: %s", job_id, detail)
            job.update(status="timeout", error=detail,
                       elapsedMs=int((time.time() - started) * 1000))
            return
        except FileNotFoundError:
            job.update(status="error", error="找不到 hermes 命令，检查镜像构建是否成功")
            return

        # 没有 --continue 可恢复的历史会话时，去掉它重试一次
        if (p.returncode != 0 or not (p.stdout or "").strip()) and use_continue:
            _has_session = False
            try:
                p = _run(_build_cmd(message, False), CHAT_TIMEOUT_S)
            except subprocess.TimeoutExpired as e:
                detail = _tail(e.stdout) or _tail(e.stderr)
                job.update(status="timeout", error=detail,
                           elapsedMs=int((time.time() - started) * 1000))
                return

        out = (p.stdout or "").strip()
        if p.returncode != 0 or not out:
            err = ((p.stderr or "") + " " + out).strip()[-800:] or "hermes 无输出"
            app.logger.warning("[job %s] fail exit=%s: %s", job_id, p.returncode, err)
            job.update(status="error", error=err,
                       elapsedMs=int((time.time() - started) * 1000))
            return

        _has_session = True
        elapsed = int((time.time() - started) * 1000)
        app.logger.info("[job %s] done in %sms", job_id, elapsed)
        job.update(status="done", reply=out, elapsedMs=elapsed)


@app.post("/chat")
def chat():
    data = request.get_json(force=True, silent=True) or {}
    message = str(data.get("message") or "").strip()
    if not message:
        return jsonify(code=1, msg="message 不能为空"), 400

    job_id = uuid.uuid4().hex[:12]
    _jobs[job_id] = {"status": "running", "reply": "", "error": "",
                     "elapsedMs": 0, "startedAt": time.time()}

    # 只保留最近 MAX_JOBS 条任务记录
    if len(_jobs) > MAX_JOBS:
        for old in sorted(_jobs, key=lambda k: _jobs[k]["startedAt"])[:-MAX_JOBS]:
            _jobs.pop(old, None)

    threading.Thread(target=_worker, args=(job_id, message), daemon=True).start()
    return jsonify(code=0, jobId=job_id)


@app.get("/chat/result")
def chat_result():
    job_id = str(request.args.get("jobId") or "")
    job = _jobs.get(job_id)
    if not job:
        return jsonify(code=1, msg="任务不存在或已过期"), 404
    resp = {"code": 0, "status": job["status"], "elapsedMs": job["elapsedMs"]}
    if job["status"] == "done":
        resp["reply"] = job["reply"]
    elif job["status"] in ("error", "timeout"):
        resp["msg"] = job["error"] or "未知错误"
    return jsonify(resp)


@app.post("/reset")
def reset():
    global _has_session
    with _lock:
        _has_session = False
    return jsonify(code=0, msg="已回到新会话（如需彻底清空 Hermes 记忆，重启实例即可）")


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8080")))
