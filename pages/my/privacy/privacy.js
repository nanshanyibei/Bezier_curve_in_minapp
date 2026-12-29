const wipe = require('../../../utils/wipe');

const VERSION = '1.2.0';

Page({
  data: {
    version: VERSION
  },

  /** 清除数据：区分「本机缓存」和「云端数据」两档 */
  onClearAll() {
    wx.showActionSheet({
      itemList: ['清除本机缓存（云端保留）', '删除云端数据（彻底删除）'],
      success: (res) => {
        if (res.tapIndex === 0) this.clearLocal();
        else if (res.tapIndex === 1) this.confirmCloud();
      }
    });
  },

  clearLocal() {
    wx.showModal({
      title: '清除本机缓存',
      content: '只删除本机保存的内容。云端数据保留，下次打开会自动同步回来。',
      confirmText: '清除',
      confirmColor: '#ef7d7d',
      success: (res) => {
        if (!res.confirm) return;
        wipe.wipeLocal();
        wx.showToast({ title: '已清除本机缓存', icon: 'success' });
      }
    });
  },

  /** 第一步确认：列出删除范围并引导先做备份 */
  confirmCloud() {
    wx.showModal({
      title: '删除云端数据',
      content: '将永久删除云端保存的全部日记、旅行足迹与回忆照片、路线、景区标记、衣橱与搭配、今天吃什么数据、对话记录，无法恢复。\n\n建议先到「数据备份与恢复」导出 JSON 备份。',
      cancelText: '取消',
      confirmText: '继续删除',
      confirmColor: '#ef7d7d',
      success: (res) => {
        if (!res.confirm) return;
        this.confirmCloudAgain();
      }
    });
  },

  /** 第二步确认：不可恢复 */
  confirmCloudAgain() {
    wx.showModal({
      title: '再次确认',
      content: '云端数据将被永久删除，且本机对应缓存也会清空。确定继续？',
      confirmText: '永久删除',
      confirmColor: '#ef7d7d',
      success: (res) => {
        if (!res.confirm) return;
        this.doWipeCloud();
      }
    });
  },

  doWipeCloud() {
    wx.showLoading({ title: '正在删除', mask: true });
    wipe.wipeCloud().then((r) => {
      wx.hideLoading();
      if (r.ok) {
        wipe.wipeLocal();
        wx.showToast({ title: '已删除云端数据', icon: 'success' });
        return;
      }
      if (r.reason === 'no-cloud') {
        wx.showModal({
          title: '未配置云端',
          content: '当前未连接云端，无需删除。',
          showCancel: false
        });
        return;
      }
      const failed = (r.collections || []).filter((c) => !c.ok).map((c) => c.name);
      if (r.photos && !r.photos.ok) failed.push('回忆照片');
      wx.showModal({
        title: '部分数据删除失败',
        content: '以下数据未能删除：' + (failed.join('、') || '未知') +
          '。本机数据已保留，请检查网络后重试。',
        showCancel: false
      });
    }).catch(() => {
      wx.hideLoading();
      wx.showModal({
        title: '删除失败',
        content: '请检查网络后重试。本机数据已保留。',
        showCancel: false
      });
    });
  }
});
