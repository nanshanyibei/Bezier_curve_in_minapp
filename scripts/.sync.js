// 以数据库为准，重建 content/details/*.json（临时脚本）
const fs = require('fs');
const { execFileSync } = require('child_process');
const CLI = 'C:/nvm4w/nodejs/node_modules/@cloudbase/cli/bin/tcb';
const ENV = 'ai-walk-d6g6stcxs36a8e427';

const pipe = JSON.stringify({
  aggregate: 'attraction_details',
  pipeline: [{ $match: { _id: { $regex: '^p_' } } }, { $sort: { _id: 1 } }],
  cursor: {},
});
const cmds = [{ TableName: 'attraction_details', CommandType: 'COMMAND', Command: pipe }];
const out = execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', JSON.stringify(cmds), '--json'], {
  encoding: 'utf8', maxBuffer: 60 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
});
const arr = JSON.parse(out);
const rows = ((arr.data && arr.data.results) || []).flat();

// 解包 Mongo 扩展 JSON
function unwrap(v) {
  if (Array.isArray(v)) return v.map(unwrap);
  if (v && typeof v === 'object') {
    if (v.$numberInt) return parseInt(v.$numberInt, 10);
    if (v.$numberLong) return parseInt(v.$numberLong, 10);
    if (v.$numberDouble) return parseFloat(v.$numberDouble);
    if (v.$oid) return v.$oid;
    const o = {};
    for (const k of Object.keys(v)) o[k] = unwrap(v[k]);
    return o;
  }
  return v;
}

let tot = 0, has = 0;
for (const raw of rows) {
  const doc = unwrap(raw);
  const prov = String(doc._id).replace('p_', '');
  const payload = {
    prov: Number(prov),
    v: doc.v || 1,
    updatedAt: doc.updatedAt || Date.now(),
    note: doc.note || '',
    spots: doc.spots || [],
  };
  tot += payload.spots.length;
  has += payload.spots.filter((s) => s.img).length;
  fs.writeFileSync('content/details/' + prov + '.json', JSON.stringify(payload, null, 2) + '\n', 'utf8');
}
console.log('重建 ' + rows.length + ' 个省，图片 ' + has + '/' + tot);
