// 统计各省 spots 图片覆盖率（临时脚本）
const fs = require('fs');
const { execFileSync } = require('child_process');
const CLI = 'C:/nvm4w/nodejs/node_modules/@cloudbase/cli/bin/tcb';
const ENV = 'ai-walk-d6g6stcxs36a8e427';

const pipe = JSON.stringify({
  aggregate: 'attraction_details',
  pipeline: [
    { $match: { _id: { $regex: '^p_' } } },
    { $project: { total: { $size: '$spots' }, withImg: { $size: { $filter: { input: '$spots', as: 's', cond: { $gt: [{ $strLenCP: { $ifNull: ['$$s.img', ''] } }, 0] } } } } } },
    { $sort: { _id: 1 } },
  ],
  cursor: {},
});
const cmds = [{ TableName: 'attraction_details', CommandType: 'COMMAND', Command: pipe }];

let out = '';
try {
  out = execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', JSON.stringify(cmds), '--json'], {
    encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  });
} catch (e) {
  fs.writeFileSync('scripts/.cov.err.txt', (e.stdout || '') + '\n' + (e.stderr || ''), 'utf8');
  console.log('FAILED, see scripts/.cov.err.txt');
  process.exit(1);
}

fs.writeFileSync('scripts/.cov.raw.json', out, 'utf8');
let rows = [];
try {
  const arr = JSON.parse(out);
  const flat = (arr.data && arr.data.results) || [];
  rows = flat.flat();
} catch (e) {
  console.log('parse fail');
  process.exit(1);
}

function num(v) {
  if (typeof v === 'number') return v;
  if (v && typeof v === 'object') {
    if (v.$numberInt) return parseInt(v.$numberInt, 10);
    if (v.$numberLong) return parseInt(v.$numberLong, 10);
    if (v.$numberDouble) return Math.round(parseFloat(v.$numberDouble));
  }
  return 0;
}
rows.sort((a, b) => String(a._id).localeCompare(String(b._id)));
let tAll = 0, iAll = 0;
const lines = [];
for (const r of rows) {
  const id = r._id || r.adcode;
  if (!id) continue;
  const t = num(r.total), w = num(r.withImg);
  tAll += t;
  iAll += w;
  lines.push(id.replace('p_', '') + ': ' + w + '/' + t);
}
console.log(lines.join('\n'));
console.log('---');
console.log('省份文档数: ' + lines.length + '，总景区: ' + tAll + '，有图: ' + iAll + '，缺图: ' + (tAll - iAll));
