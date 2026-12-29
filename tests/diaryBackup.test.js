const test = require('node:test');
const assert = require('node:assert');
const backup = require('../utils/diaryBackup');

test('weekOf / fmtDate', () => {
  assert.strictEqual(backup.weekOf('2026-12-28'), '周一');
  assert.strictEqual(backup.weekOf('2026-12-25'), '周五');
  assert.strictEqual(backup.weekOf('bad'), '');
  assert.strictEqual(backup.fmtDate(new Date(2026, 11, 28, 23, 30).getTime()), '2026-12-28');
});

test('buildMarkdown 空数组只有 frontmatter 与标题', () => {
  const md = backup.buildMarkdown([], new Date(2026, 11, 28).getTime());
  assert.ok(md.includes('count: 0'));
  assert.ok(md.includes('exported_at: 2026-12-28'));
  assert.ok(md.includes('# 日记（0 篇）'));
  assert.ok(!md.includes('## '));
});

test('buildMarkdown 按日期升序 + 星期 + 保留正文原样 + 归一 CRLF', () => {
  const md = backup.buildMarkdown([
    { date: '2026-12-28', text: '# 标题\r\n- 列表 **加粗** 😀\r\n', updatedAt: 2 },
    { date: '2026-12-25', text: '第一篇', updatedAt: 1 },
    { date: '2026-12-28', text: '   ', updatedAt: 3 } // 空白被过滤
  ], new Date(2026, 11, 28).getTime());
  assert.ok(md.indexOf('## 2026-12-25 · 周五') < md.indexOf('## 2026-12-28 · 周一'));
  assert.ok(md.includes('# 标题\n- 列表 **加粗** 😀'));
  assert.ok(!md.includes('\r'));
  assert.ok(md.includes('count: 2'));
});

test('buildBackup 结构', () => {
  const b = backup.buildBackup([
    { date: '2026-12-28', text: ' a ', updatedAt: 5 },
    { date: '2026-12-27', text: '', updatedAt: 6 }
  ], 1000);
  assert.strictEqual(b.app, 'bezier-workbench');
  assert.strictEqual(b.type, 'diary-backup');
  assert.strictEqual(b.version, 1);
  assert.strictEqual(b.exportedAt, 1000);
  assert.strictEqual(b.count, 1);
  assert.deepStrictEqual(b.entries, [{ date: '2026-12-28', text: 'a', updatedAt: 5 }]);
});

test('validateBackup 各种非法输入', () => {
  assert.strictEqual(backup.validateBackup(null).reason, 'not-json');
  assert.strictEqual(backup.validateBackup({}).reason, 'wrong-type');
  assert.strictEqual(backup.validateBackup({ app: 'bezier-workbench', type: 'diary-backup' }).reason, 'no-entries');
  const r = backup.validateBackup({
    app: 'bezier-workbench', type: 'diary-backup',
    entries: [
      { date: '2026-12-28', text: 'ok', updatedAt: 1 },
      { date: '2026/12/28', text: 'bad date', updatedAt: 2 },
      { date: '2026-12-27', text: '  ', updatedAt: 3 },
      null
    ]
  });
  assert.strictEqual(r.ok, true);
  assert.strictEqual(r.valid.length, 1);
  assert.strictEqual(r.invalidCount, 3);
});

test('mergeEntries 新者胜 / 新增 / 跳过 / 缺时间戳按最新', () => {
  const local = [
    { date: '2026-12-26', text: 'local-new', updatedAt: 200 },
    { date: '2026-12-27', text: 'local-old', updatedAt: 100 }
  ];
  const incoming = [
    { date: '2026-12-26', text: 'remote-old', updatedAt: 150 }, // 跳过
    { date: '2026-12-27', text: 'remote-new', updatedAt: 200 }, // 更新
    { date: '2026-12-28', text: 'added', updatedAt: 0 }        // 新增，缺时间戳
  ];
  const m = backup.mergeEntries(local, incoming, 999);
  assert.strictEqual(m.added, 1);
  assert.strictEqual(m.updated, 1);
  assert.strictEqual(m.skipped, 1);
  assert.strictEqual(m.changed.length, 2);
  const d27 = m.entries.find((e) => e.date === '2026-12-27');
  assert.strictEqual(d27.text, 'remote-new');
  const d28 = m.entries.find((e) => e.date === '2026-12-28');
  assert.strictEqual(d28.updatedAt, 999);
});

test('mergeEntries 幂等：同批再次合并全部跳过', () => {
  const local = [{ date: '2026-12-28', text: 'x', updatedAt: 500 }];
  const incoming = [{ date: '2026-12-28', text: 'x', updatedAt: 500 }];
  const m = backup.mergeEntries(local, incoming);
  assert.strictEqual(m.changed.length, 0);
  assert.strictEqual(m.skipped, 1);
});

test('mergeEntries 同批重复日期后者生效（updatedAt 更大时）', () => {
  const m = backup.mergeEntries([], [
    { date: '2026-12-28', text: 'first', updatedAt: 100 },
    { date: '2026-12-28', text: 'second', updatedAt: 200 }
  ]);
  assert.strictEqual(m.entries.length, 1);
  assert.strictEqual(m.entries[0].text, 'second');
});
