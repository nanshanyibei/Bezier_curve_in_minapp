// 把 batch-commons 产出的 .sel-<prov>.json 上传云存储 + 写库（临时脚本）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ENV = 'ai-walk-d6g6stcxs36a8e427';
const CLI = 'C:/nvm4w/nodejs/node_modules/@cloudbase/cli/bin/tcb';

function pageUrl(title) {
  return 'https://commons.wikimedia.org/wiki/' + encodeURIComponent(title.replace(/ /g, '_'));
}

function tcbStorageUpload(local, cloudPath) {
  try {
    const out = execFileSync('tcb', ['storage', 'upload', local, cloudPath, '-e', ENV], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 20 * 1024 * 1024,
    });
    return out.includes('成功') || out.includes('success');
  } catch (e) {
    const txt = (e.stdout || '').toString() + (e.stderr || '').toString();
    return txt.includes('成功') || txt.includes('success');
  }
}

async function processProv(prov) {
  const selPath = 'scripts/.sel-' + prov + '.json';
  if (!fs.existsSync(selPath)) return { prov, skip: true };
  const sel = JSON.parse(fs.readFileSync(selPath, 'utf8'));
  const picked = sel.selected.filter((s) => s.file);
  if (!picked.length) return { prov, done: 0, total: sel.total || 0 };

  // 1) 上传云存储
  const ENV_BASE = 'cloud://ai-walk-d6g6stcxs36a8e427.6169-ai-walk-d6g6stcxs36a8e427-1535157530/attractions/' + prov + '/';
  const cmds = [];
  const dbUpdates = [];
  for (const s of picked) {
    const local = path.join('content', 'images', prov, s.file);
    const cloudPath = 'attractions/' + prov + '/' + s.file;
    if (!fs.existsSync(local)) { console.log('  !! 缺文件：' + prov + '/' + s.file); continue; }
    const ok = tcbStorageUpload(local, cloudPath);
    if (!ok) { console.log('  !! 上传失败：' + cloudPath); continue; }
    console.log('  ↑ ' + cloudPath);

    const img = ENV_BASE + s.file;
    const credit = (s.artist || 'Unknown') + ' / ' + (s.license || 'Unknown');
    const source = pageUrl(s.title);

    dbUpdates.push({
      name: s.name, img, imgCredit: credit, imgSource: source,
      artist: s.artist, license: s.license, title: s.title, page: source, file: s.file, prov,
    });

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

  // 2) 写数据库
  if (cmds.length) {
    fs.writeFileSync('scripts/.mgo.json', JSON.stringify(cmds, null, 1), 'utf8');
    try {
      const out = execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', JSON.stringify(cmds), '--json'], {
        encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 20 * 1024 * 1024,
      });
      // 统计 nModified=1 的数量
      const okMatches = (out.match(/"nModified":\s*\{[^\d]*?\$\(numberInt\)":"1"/g) || []).length;
      console.log('  DB: ' + okMatches + '/' + cmds.length + ' 更新成功');
    } catch (e) {
      console.log('  !! DB 批量更新失败，逐条重试');
      for (const cmd of cmds) {
        try {
          execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', JSON.stringify([cmd]), '--json'], {
            encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 5 * 1024 * 1024,
          });
        } catch (e2) {
          console.log('    !! ' + cmd.Command.slice(0, 80));
        }
      }
    }
  }

  // 3) 追加 credits.json
  const creditsPath = 'content/images/credits.json';
  const credits = JSON.parse(fs.readFileSync(creditsPath, 'utf8')).filter((c) => c.prov !== prov);
  dbUpdates.forEach((u) => {
    credits.push({ prov, name: u.name, file: u.file, author: u.artist || '', license: u.license || '', page: u.page, source: 'Wikimedia Commons' });
  });
  fs.writeFileSync(creditsPath, JSON.stringify(credits, null, 2) + '\n', 'utf8');

  return { prov, done: dbUpdates.length, total: picked.length };
}

(async () => {
  const targetProvs = process.argv.slice(2);
  const files = fs.readdirSync('backup/wxcloud-import/attraction_details').filter((f) => f.startsWith('p_') && f.endsWith('.json'));
  const provs = files.map((f) => f.replace('p_', '').replace('.json', ''))
    .filter((p) => !targetProvs.length || targetProvs.includes(p));

  console.log('准备省份：' + provs.join(', '));
  const summary = [];
  for (const prov of provs) {
    console.log('\n========== 上传+写库 prov=' + prov + ' ==========');
    try { summary.push(await processProv(prov)); } catch (e) { console.log('!! ' + prov + ' 异常：' + e.message); summary.push({ prov, err: e.message }); }
  }
  console.log('\n========== 汇总 ==========');
  summary.forEach((s) => console.log('  ' + s.prov + ': ' + (s.done || 0) + '/' + (s.total || 0) + (s.err ? ' ERR:' + s.err : '')));
  // 重建详情文件（本地 content/details 缺失的补一份）
  console.log('\n重建 content/details/*.json ...');
  const selFiles = fs.readdirSync('scripts').filter((f) => f.startsWith('.sel-') && f.endsWith('.json'));
  for (const f of selFiles) {
    const prov = f.replace('.sel-', '').replace('.json', '');
    const sel = JSON.parse(fs.readFileSync('scripts/' + f, 'utf8'));
    const picked = sel.selected.filter((s) => s.file);
    if (!picked.length) continue;
    const ENV_BASE = 'cloud://ai-walk-d6g6stcxs36a8e427.6169-ai-walk-d6g6stcxs36a8e427-1535157530/attractions/' + prov + '/';
    const raw = fs.readFileSync('backup/wxcloud-import/attraction_details/p_' + prov + '.json', 'utf8').split(/\r?\n/).filter(Boolean)[0];
    const doc = JSON.parse(raw);
    const map = {};
    picked.forEach((s) => {
      map[s.name] = {
        img: ENV_BASE + s.file,
        imgCredit: (s.artist || 'Unknown') + ' / ' + (s.license || 'Unknown'),
        imgSource: pageUrl(s.title),
      };
    });
    const spots = doc.spots.map((s) => {
      const p = map[s.name];
      if (!p) return s;
      return Object.assign({}, s, { img: p.img, imgCredit: p.imgCredit, imgSource: p.imgSource, src: Object.assign({}, s.src || {}, { img: 'manual' }) });
    });
    const out = { prov: Number(prov), v: doc.v || 1, updatedAt: Date.now(), note: doc.note || '脚本自动配图', spots };
    fs.writeFileSync('content/details/' + prov + '.json', JSON.stringify(out, null, 2) + '\n', 'utf8');
  }
  console.log('done.');
})();
