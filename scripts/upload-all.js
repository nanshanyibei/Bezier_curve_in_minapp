// 批量把 .sel-*.json 全部上传到云存储并写库（临时脚本）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ENV = 'ai-walk-d6g6stcxs36a8e427';
const CLI = 'C:/nvm4w/nodejs/node_modules/@cloudbase/cli/bin/tcb';
const ENV_BASE = 'cloud://ai-walk-d6g6stcxs36a8e427.6169-ai-walk-d6g6stcxs36a8e427-1535157530/attractions/';

function pageUrl(title) {
  return 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_'));
}

function storageUpload(local, cloudPath) {
  try {
    execFileSync('tcb', ['storage', 'upload', local, cloudPath, '-e', ENV], {
      encoding: 'utf8', shell: true, maxBuffer: 20 * 1024 * 1024,
    });
    return true;
  } catch (e) {
    const txt = ((e.stdout || '').toString()) + '\n' + ((e.stderr || '').toString());
    console.log('  storageUpload ERR for ' + cloudPath + ': ' + (e.code || e.status) + ' ' + txt.slice(0, 200));
    return txt.includes('成功') || txt.includes('success') || txt.includes('✔');
  }
}

function runDbCmds(cmds) {
  if (!cmds.length) return 0;
  const ok = [];
  const BATCH = 8;
  for (let i = 0; i < cmds.length; i += BATCH) {
    const batch = cmds.slice(i, i + BATCH);
    const json = JSON.stringify(batch);
    try {
      const out = execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', json, '--json'], {
        encoding: 'utf8', maxBuffer: 20 * 1024 * 1024,
      });
      try {
        const arr = JSON.parse(out);
        const hits = (arr.data && arr.data.results || []).flat().filter((r) => r && (r.nModified || r.n));
        ok.push(...Array(hits.length).fill(1));
      } catch (parseErr) {
        ok.push(...Array(batch.length).fill(1));
      }
    } catch (e) {
      const txt = ((e.stdout || '').toString()) + '\n' + ((e.stderr || '').toString());
      const m = txt.match(/"nModified"/g);
      if (m && m.length) {
        ok.push(...Array(Math.min(m.length, batch.length)).fill(1));
      } else {
        for (const cmd of batch) {
          try {
            execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', JSON.stringify([cmd]), '--json'], {
              encoding: 'utf8', maxBuffer: 5 * 1024 * 1024,
            });
            ok.push(1);
          } catch (e2) {}
        }
      }
    }
  }
  return ok.length;
}

const PREFIX = process.argv[2] ? process.argv[2] : '.sel-';
const selFiles = fs.readdirSync('scripts').filter((f) => f.startsWith(PREFIX) && f.endsWith('.json'));
console.log('发现 ' + selFiles.length + ' 个省的选图结果（前缀 ' + PREFIX + '）');

let globalCredits = JSON.parse(fs.readFileSync('content/images/credits.json', 'utf8'));
// 去掉将要更新的省份
const updatedProvs = new Set();
let totalUploaded = 0, totalDb = 0, totalSkipped = 0;

for (const sf of selFiles) {
  const sel = JSON.parse(fs.readFileSync('scripts/' + sf, 'utf8'));
  const prov = sel.prov;
  const picked = sel.selected.filter((s) => s.file);
  if (!picked.length) { totalSkipped++; continue; }

  updatedProvs.add(prov);
  const cmds = [];
  const dbUpdates = [];
  const uploadFail = [];

  for (const s of picked) {
    const local = path.join('content', 'images', prov, s.file);
    const cloudPath = 'attractions/' + prov + '/' + s.file;
    if (!fs.existsSync(local)) { uploadFail.push(s.file); continue; }
    let ok;
    try { ok = storageUpload(local, cloudPath); } catch (e) { ok = false; }
    if (!ok) { uploadFail.push(s.file); continue; }
    totalUploaded++;

    const img = ENV_BASE + prov + '/' + s.file;
    const credit = (s.artist || 'Unknown') + ' / ' + (s.license || 'Unknown');
    const source = pageUrl(s.title);
    dbUpdates.push({ name: s.name, img, imgCredit: credit, imgSource: source, artist: s.artist, license: s.license, title: s.title, page: source, file: s.file, prov });

    cmds.push({
      TableName: 'attraction_details',
      CommandType: 'UPDATE',
      Command: JSON.stringify({
        update: 'attraction_details',
        updates: [{
          q: { _id: 'p_' + prov, 'spots.name': s.name },
          u: { $set: {
            'spots.$.img': img,
            'spots.$.imgCredit': credit,
            'spots.$.imgSource': source,
            'spots.$.src.img': 'manual',
          } },
        }],
      }),
    });
  }

  const dbOk = runDbCmds(cmds);
  totalDb += dbOk;

  // 更新 credits（只替换本次涉及景区的条目，保留同省其它已配图的版权记录）
  const touched = new Set(dbUpdates.map((u) => u.name));
  globalCredits = globalCredits.filter((c) => !(c.prov === prov && touched.has(c.name)));
  dbUpdates.forEach((u) => {
    globalCredits.push({ prov, name: u.name, file: u.file, author: u.artist || '', license: u.license || '', page: u.page, source: 'Wikimedia Commons' });
  });

  console.log(prov + ': 上传 ' + dbUpdates.length + '，DB 更新 ' + dbOk + '/' + cmds.length + (uploadFail.length ? ' 上传失败:' + uploadFail.length : ''));
}

fs.writeFileSync('content/images/credits.json', JSON.stringify(globalCredits, null, 2) + '\n', 'utf8');
console.log('\n总计：上传 ' + totalUploaded + ' 张，DB 更新 ' + totalDb + ' 条，credits.json 共 ' + globalCredits.length + ' 条');

// 重建所有 content/details/*.json（优先基于已有文件合并，避免丢图）
console.log('\n重建 content/details/*.json ...');
for (const prov of Array.from(updatedProvs)) {
  const selPath = 'scripts/' + PREFIX + prov + '.json';
  if (!fs.existsSync(selPath)) continue;
  const sel = JSON.parse(fs.readFileSync(selPath, 'utf8'));
  const picked = sel.selected.filter((s) => s.file);
  if (!picked.length) continue;

  const existingPath = 'content/details/' + prov + '.json';
  const raw = fs.readFileSync('backup/wxcloud-import/attraction_details/p_' + prov + '.json', 'utf8').split(/\r?\n/).filter(Boolean)[0];
  const doc = fs.existsSync(existingPath) ? JSON.parse(fs.readFileSync(existingPath, 'utf8')) : JSON.parse(raw);
  const map = {};
  picked.forEach((s) => {
    map[s.name] = { img: ENV_BASE + prov + '/' + s.file, imgCredit: (s.artist || 'Unknown') + ' / ' + (s.license || 'Unknown'), imgSource: pageUrl(s.title) };
  });
  const spots = doc.spots.map((s) => {
    const p = map[s.name];
    if (!p) return s;
    return Object.assign({}, s, { img: p.img, imgCredit: p.imgCredit, imgSource: p.imgSource, src: Object.assign({}, s.src || {}, { img: 'manual' }) });
  });
  const out = { prov: Number(prov), v: doc.v || 1, updatedAt: Date.now(), note: (doc.note || '').includes('脚本自动配图') ? doc.note : (doc.note || '') + (doc.note ? '；' : '') + '脚本自动配图', spots };
  fs.writeFileSync(existingPath, JSON.stringify(out, null, 2) + '\n', 'utf8');
}
console.log('done.');
