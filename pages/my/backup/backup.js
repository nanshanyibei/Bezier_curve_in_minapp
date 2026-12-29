const diaryStore = require('../../../utils/diaryStore');
const diaryBackup = require('../../../utils/diaryBackup');

const VERSION = '1.2.0';

Page({
  data: {
    version: VERSION,
    count: 0,
    chars: 0,
    lastExportAt: 0,
    lastRestoreAt: 0,
    lastExportText: '从未',
    lastRestoreText: '从未',
    busy: '' // '' | 'export-md' | 'export-json' | 'restore'
  },

  onShow() {
    this.refresh();
  },

  refresh() {
    const s = diaryStore.stats();
    let lastExportAt = 0;
    let lastRestoreAt = 0;
    try {
      lastExportAt = wx.getStorageSync('backup.lastExportAt') || 0;
      lastRestoreAt = wx.getStorageSync('backup.lastRestoreAt') || 0;
    } catch (e) { /* ignore */ }
    this.setData({
      count: s.count,
      chars: s.chars,
      lastExportAt: lastExportAt,
      lastRestoreAt: lastRestoreAt,
      lastExportText: this.fmtTime(lastExportAt),
      lastRestoreText: this.fmtTime(lastRestoreAt)
    });
  },

  fmtTime(ts) {
    if (!ts) return '从未';
    const d = new Date(ts);
    const pad = (n) => (n < 10 ? '0' + n : '' + n);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  },

  /** 导出：同步构造内容 + 同步写文件，确保 shareFileMessage 在用户手势调用栈内 */
  onExportMd() { this.doExport('md'); },
  onExportJson() { this.doExport('json'); },

  doExport(kind) {
    if (this.data.busy) return;
    if (!this.data.count) {
      wx.showToast({ title: '还没有日记', icon: 'none' });
      return;
    }
    const now = Date.now();
    const entries = diaryStore.list();
    let content = '';
    let fileName = '';
    try {
      if (kind === 'md') {
        content = diaryBackup.buildMarkdown(entries, now);
        fileName = 'diary-' + diaryBackup.fmtDate(now) + '.md';
      } else {
        content = JSON.stringify(diaryBackup.buildBackup(entries, now), null, 2);
        fileName = 'diary-backup-' + diaryBackup.fmtDate(now) + '.json';
      }
    } catch (e) {
      wx.showToast({ title: '导出失败：内容生成异常', icon: 'none' });
      return;
    }
    this.setData({ busy: kind === 'md' ? 'export-md' : 'export-json' });
    this.saveShareOrCopy(fileName, content, () => {
      try { wx.setStorageSync('backup.lastExportAt', now); } catch (e) { /* ignore */ }
      this.setData({
        busy: '',
        lastExportAt: now,
        lastExportText: this.fmtTime(now)
      });
    }, (err) => {
      this.setData({ busy: '' });
      wx.showToast({ title: '导出失败：' + ((err && err.message) || '请检查存储空间'), icon: 'none' });
    });
  },

  /** 写文件 → 系统分享；分享不可用时降级复制到剪贴板 */
  saveShareOrCopy(fileName, content, onDone, onFail) {
    let path = '';
    try {
      const fs = wx.getFileSystemManager();
      const dir = wx.env.USER_DATA_PATH + '/export';
      try { fs.accessSync(dir); } catch (e) { fs.mkdirSync(dir, true); }
      this.pruneOldExports(fs, dir, 5);
      path = dir + '/' + fileName;
      fs.writeFileSync(path, content, 'utf8');
    } catch (e) {
      onFail && onFail(e);
      return;
    }
    this.shareFile(path, fileName).then((r) => {
      if (r === 'ok') {
        onDone && onDone();
        return;
      }
      if (r === 'cancel') {
        onDone && onDone();
        return;
      }
      wx.setClipboardData({
        data: content,
        success: () => {
          wx.showToast({ title: '当前环境不支持文件分享，已复制到剪贴板', icon: 'none', duration: 2500 });
          onDone && onDone();
        },
        fail: () => { onFail && onFail(new Error('复制失败')); }
      });
    });
  },

  shareFile(path, fileName) {
    return new Promise((resolve) => {
      if (!wx.canIUse('shareFileMessage')) {
        resolve('unsupported');
        return;
      }
      wx.shareFileMessage({
        filePath: path,
        fileName: fileName,
        success: () => resolve('ok'),
        fail: (err) => {
          const msg = (err && err.errMsg) || '';
          resolve(/cancel/.test(msg) ? 'cancel' : 'unsupported');
        }
      });
    });
  },

  /** 只保留最近 keep 个导出文件，防止 USER_DATA_PATH 堆积 */
  pruneOldExports(fs, dir, keep) {
    try {
      const files = fs.readdirSync(dir)
        .map((n) => {
          const p = dir + '/' + n;
          let t = 0;
          try { t = fs.statSync(p).mtimeMs || 0; } catch (e) { /* ignore */ }
          return { p: p, t: t };
        })
        .sort((a, b) => b.t - a.t);
      files.slice(keep).forEach((f) => {
        try { fs.unlinkSync(f.p); } catch (e) { /* ignore */ }
      });
    } catch (e) { /* 读目录失败忽略 */ }
  },

  // ---------- 从 JSON 备份恢复 ----------

  onImportJson() {
    if (this.data.busy) return;
    wx.chooseMessageFile({
      count: 1,
      type: 'file',
      extension: ['json'],
      success: (res) => {
        const f = res.tempFiles && res.tempFiles[0];
        if (!f) return;
        if (f.size > diaryBackup.MAX_IMPORT_BYTES) {
          wx.showToast({ title: '文件过大（>5MB），无法恢复', icon: 'none' });
          return;
        }
        this.setData({ busy: 'restore' });
        wx.getFileSystemManager().readFile({
          filePath: f.path,
          encoding: 'utf8',
          success: (r) => this.applyBackup(r.data),
          fail: () => {
            this.setData({ busy: '' });
            wx.showToast({ title: '文件读取失败', icon: 'none' });
          }
        });
      }
      // fail：用户取消选择时静默
    });
  },

  applyBackup(text) {
    let obj = null;
    try { obj = JSON.parse(text); } catch (e) { /* 交给 validateBackup 报 not-json */ }
    const check = diaryBackup.validateBackup(obj);
    if (!check.ok) {
      this.setData({ busy: '' });
      const tip = check.reason === 'wrong-type' ? '不是本小程序导出的备份文件' : '文件无法解析';
      wx.showModal({ title: '无法恢复', content: tip, showCancel: false });
      return;
    }
    const merged = diaryBackup.mergeEntries(diaryStore.list(), check.valid);
    const written = diaryStore.setEntries(merged.changed);
    const now = Date.now();
    try { wx.setStorageSync('backup.lastRestoreAt', now); } catch (e) { /* ignore */ }
    this.setData({ busy: '', lastRestoreAt: now, lastRestoreText: this.fmtTime(now) });
    this.refresh();
    wx.showModal({
      title: '恢复完成',
      content: '恢复 ' + written + ' 篇（新增 ' + merged.added + '，更新 ' + merged.updated +
        '），跳过 ' + merged.skipped + ' 篇（本地较新）' +
        (check.invalidCount ? '，忽略 ' + check.invalidCount + ' 条无效数据' : ''),
      showCancel: false,
      confirmText: '知道了'
    });
  }
});
