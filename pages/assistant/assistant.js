// Agent 对话页：走微信云托管 callContainer，后端为 hermes-cloudrun 网关（Hermes Agent）
const ENV_ID = 'prod-d6gpein6d14e3d039';
const SERVICE = 'flask-7upk';
const HISTORY_KEY = 'hermes.messages';
const MAX_KEEP = 60; // 本地最多保留 60 条

let idSeq = Date.now();

const SUGGESTIONS = [
  '你是谁？介绍一下自己',
  '帮我写一个 Python 脚本统计文件夹大小',
  '搜一下今天的 AI 新闻',
  '每天早上 8 点给我一句天气提醒'
];

Page({
  data: {
    messages: [],
    input: '',
    busy: false,
    canSend: false,
    scrollInto: '',
    suggestions: SUGGESTIONS
  },

  onLoad() {
    try { wx.cloud.init({ env: ENV_ID }); } catch (e) { /* 已初始化则忽略 */ }
    const cached = wx.getStorageSync(HISTORY_KEY);
    if (Array.isArray(cached) && cached.length) this.setData({ messages: cached });
    this.scrollToEnd();
  },

  onInput(e) {
    this.setData({ input: e.detail.value, canSend: !!e.detail.value.trim() && !this.data.busy });
  },

  onSend() {
    const text = this.data.input.trim();
    if (!text || this.data.busy) return;
    this.setData({ input: '', canSend: false });

    const userMsg = { id: 'u' + (idSeq++), role: 'user', content: text };
    const replyMsg = {
      id: 'a' + (idSeq++),
      role: 'assistant',
      content: '',
      streaming: true,
      elapsedText: ''
    };
    const messages = this.data.messages.concat([userMsg, replyMsg]);
    const replyIndex = messages.length - 1;

    this.setData({ messages: messages, busy: true, scrollInto: replyMsg.id });
    const startedAt = Date.now();
    const tick = () => { this.patchStreaming(replyIndex, ((Date.now() - startedAt) / 1000).toFixed(0) + 's…'); };

    // 异步模式：先拿任务 ID，再轮询结果（绕开 callContainer 60s 上限）
    wx.cloud.callContainer({
      config: { env: ENV_ID },
      path: '/chat',
      method: 'POST',
      data: { message: text },
      header: { 'X-WX-SERVICE': SERVICE }
    }).then((res) => {
      const r = (res && res.data) || {};
      if (r.code !== 0 || !r.jobId) {
        this.patchReply(replyIndex, '⚠️ ' + (r.msg || '提交任务失败'), ((Date.now() - startedAt) / 1000).toFixed(1) + 's');
        return;
      }
      this.pollResult(r.jobId, replyIndex, startedAt, tick);
    }).catch((err) => {
      const raw = (err && (err.errMsg || err.message)) || '云托管调用失败';
      this.patchReply(replyIndex, '⚠️ ' + raw, ((Date.now() - startedAt) / 1000).toFixed(1) + 's');
    });
  },

  pollResult(jobId, replyIndex, startedAt, tick) {
    const pollOnce = () => {
      wx.cloud.callContainer({
        config: { env: ENV_ID },
        path: '/chat/result?jobId=' + jobId,
        method: 'GET',
        header: { 'X-WX-SERVICE': SERVICE }
      }).then((res) => {
        if (!this.data.busy) return; // 页面已重置/离开
        const r = (res && res.data) || {};
        const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1) + 's';
        if (r.code !== 0) {
          this.patchReply(replyIndex, '⚠️ ' + (r.msg || '查询任务失败'), elapsed);
          return;
        }
        if (r.status === 'running') {
          tick();
          this._pollTimer = setTimeout(pollOnce, 3000);
          return;
        }
        if (r.status === 'done') {
          this.patchReply(replyIndex, r.reply || '（Hermes 没有返回内容）', elapsed);
        } else if (r.status === 'timeout') {
          this.patchReply(replyIndex, '⏱ 回复超时。\n' + (r.msg || ''), elapsed);
        } else {
          this.patchReply(replyIndex, '⚠️ ' + (r.msg || '任务失败'), elapsed);
        }
      }).catch((err) => {
        if (!this.data.busy) return;
        // 轮询单次失败不终止，继续等（网络抖动/冷启动）
        tick();
        this._pollTimer = setTimeout(pollOnce, 3000);
      });
    };
    pollOnce();
  },

  patchStreaming(replyIndex, elapsedText) {
    this.setData({ ['messages[' + replyIndex + '].elapsedText']: elapsedText });
  },

  patchReply(index, content, elapsedText) {
    this.setData({
      ['messages[' + index + '].content']: content,
      ['messages[' + index + '].streaming']: false,
      ['messages[' + index + '].elapsedText']: elapsedText,
      busy: false
    });
    this.persist();
    this.scrollToEnd();
  },

  persist() {
    const slim = this.data.messages
      .filter((m) => m.content)
      .slice(-MAX_KEEP)
      .map((m) => ({ id: m.id, role: m.role, content: m.content, elapsedText: m.elapsedText || '' }));
    wx.setStorageSync(HISTORY_KEY, slim);
  },

  onReset() {
    wx.showModal({
      title: '新会话',
      content: '清空本地记录并重置服务端会话？',
      confirmColor: '#ef7d7d',
      success: (res) => {
        if (!res.confirm) return;
        if (this._pollTimer) { clearTimeout(this._pollTimer); this._pollTimer = null; }
        wx.cloud.callContainer({
          config: { env: ENV_ID },
          path: '/reset',
          method: 'POST',
          header: { 'X-WX-SERVICE': SERVICE }
        }).catch(() => { /* 服务端状态清不掉也无妨 */ });
        wx.removeStorageSync(HISTORY_KEY);
        this.setData({ messages: [], busy: false });
      }
    });
  },

  onUnload() {
    if (this._pollTimer) { clearTimeout(this._pollTimer); this._pollTimer = null; }
  },

  onSuggestionTap(e) {
    this.setData({ input: e.currentTarget.dataset.text, canSend: !this.data.busy });
  },

  scrollToEnd() {
    this.setData({ scrollInto: 'anchor-bottom' });
  }
});
