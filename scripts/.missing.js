// 列出仍缺图的景区（临时脚本）
const fs = require('fs');
const { execFileSync } = require('child_process');
const CLI = 'C:/nvm4w/nodejs/node_modules/@cloudbase/cli/bin/tcb';
const ENV = 'ai-walk-d6g6stcxs36a8e427';

const pipe = JSON.stringify({
  aggregate: 'attraction_details',
  pipeline: [
    { $match: { _id: { $regex: '^p_' } } },
    { $project: { spots: { name: 1, img: 1, src: 1 } } },
    { $sort: { _id: 1 } },
  ],
  cursor: {},
});
const cmds = [{ TableName: 'attraction_details', CommandType: 'COMMAND', Command: pipe }];

const out = execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', JSON.stringify(cmds), '--json'], {
  encoding: 'utf8', maxBuffer: 40 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
});
const arr = JSON.parse(out);
const rows = ((arr.data && arr.data.results) || []).flat();

const missing = [];
for (const r of rows) {
  const adcode = String(r._id).replace('p_', '');
  for (const s of r.spots || []) {
    if (!s.img) missing.push({ adcode, name: s.name });
  }
}
fs.writeFileSync('scripts/.missing.json', JSON.stringify(missing, null, 2), 'utf8');
console.log('缺图 ' + missing.length + ' 个：');
for (const m of missing) console.log(m.adcode + '  ' + m.name);
