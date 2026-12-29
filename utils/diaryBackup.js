/**
 * 日记备份/恢复 纯函数（不依赖 wx，可 Node 直跑）
 *
 * Markdown 用于 Obsidian 等外部工具阅读；
 * JSON 备份用于本小程序精确恢复（合并规则：updatedAt 新者胜）。
 */
const APP_ID = 'bezier-workbench';
const BACKUP_TYPE = 'diary-backup';
const BACKUP_VERSION = 1;
const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WEEK = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

function pad2(n) {
  return n < 10 ? '0' + n : '' + n;
}

/** 本地日期 YYYY-MM-DD（不用 toISOString，避免时区偏移到前一天） */
function fmtDate(ts) {
  const d = new Date(ts == null ? Date.now() : ts);
  return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
}

/** '2026-12-28' → '周一'；手动拆分构造 Date，兼容 iOS 不解析连字符日期 */
function weekOf(date) {
  const p = String(date || '').split('-').map(Number);
  if (p.length !== 3 || !p[0] || !p[1] || !p[2]) return '';
  return WEEK[new Date(p[0], p[1] - 1, p[2]).getDay()] || '';
}

function sortedEntries(entries) {
  return (entries || [])
    .filter((e) => e && e.date && typeof e.text === 'string' && e.text.trim())
    .slice()
    .sort((a, b) => (a.date < b.date ? -1 : (a.date > b.date ? 1 : 0)));
}

/** 全部日记 → 单个 Markdown 字符串（时间线升序） */
function buildMarkdown(entries, nowTs) {
  const list = sortedEntries(entries);
  const lines = [
    '---',
    'title: 日记导出',
    'exported_at: ' + fmtDate(nowTs),
    'count: ' + list.length,
    'source: 南山工作台',
    '---',
    '',
    '# 日记（' + list.length + ' 篇）',
    ''
  ];
  list.forEach((e) => {
    const wk = weekOf(e.date);
    const text = e.text.replace(/\r\n?/g, '\n').trim();
    lines.push('## ' + e.date + (wk ? ' · ' + wk : ''), '', text, '');
  });
  return lines.join('\n');
}

/** 全部日记 → JSON 备份对象（字段与 diaryStore 条目一致） */
function buildBackup(entries, nowTs) {
  const list = sortedEntries(entries);
  return {
    app: APP_ID,
    type: BACKUP_TYPE,
    version: BACKUP_VERSION,
    exportedAt: nowTs == null ? Date.now() : nowTs,
    count: list.length,
    entries: list.map((e) => ({
      date: e.date,
      text: e.text.trim(),
      updatedAt: Number(e.updatedAt) || 0
    }))
  };
}

/**
 * 校验备份对象
 * → { ok, reason?, valid: [{date,text,updatedAt}], invalidCount }
 * reason: 'not-json' | 'wrong-type' | 'no-entries'
 */
function validateBackup(obj) {
  if (!obj || typeof obj !== 'object') return { ok: false, reason: 'not-json' };
  if (obj.app !== APP_ID || obj.type !== BACKUP_TYPE) return { ok: false, reason: 'wrong-type' };
  if (!Array.isArray(obj.entries)) return { ok: false, reason: 'no-entries' };
  const valid = [];
  let invalidCount = 0;
  obj.entries.forEach((e) => {
    if (!e || !DATE_RE.test(String(e.date || '')) ||
        typeof e.text !== 'string' || !e.text.trim()) {
      invalidCount++;
      return;
    }
    valid.push({
      date: e.date,
      text: e.text.trim(),
      updatedAt: Number(e.updatedAt) || 0
    });
  });
  return { ok: true, valid, invalidCount };
}

/**
 * 合并：新者胜
 * local: 本机全部条目；incoming: validateBackup().valid
 * → { entries 合并后全量, changed 需要写入的条目, added, updated, skipped }
 * 备份缺 updatedAt（0）视为最新，用 nowTs 补齐。
 */
function mergeEntries(local, incoming, nowTs) {
  const now = nowTs == null ? Date.now() : nowTs;
  const map = {};
  (local || []).forEach((e) => { if (e && e.date) map[e.date] = e; });
  const changed = [];
  let added = 0;
  let updated = 0;
  let skipped = 0;
  (incoming || []).forEach((src) => {
    if (!src || !src.date) return;
    let e = src;
    const cur = map[e.date];
    const eTs = Number(e.updatedAt) || 0;
    if (cur && (Number(cur.updatedAt) || 0) >= eTs) {
      skipped++;
      return;
    }
    if (!eTs) e = Object.assign({}, e, { updatedAt: now });
    map[e.date] = e;
    changed.push(e);
    if (cur) updated++;
    else added++;
  });
  return {
    entries: Object.keys(map).map((k) => map[k]),
    changed: changed,
    added: added,
    updated: updated,
    skipped: skipped
  };
}

module.exports = {
  APP_ID, BACKUP_TYPE, BACKUP_VERSION, MAX_IMPORT_BYTES,
  fmtDate, weekOf, buildMarkdown, buildBackup, validateBackup, mergeEntries
};
