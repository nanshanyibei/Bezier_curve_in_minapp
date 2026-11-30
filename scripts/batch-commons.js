// 批量从 Wikimedia Commons 为所有缺图景区找候选、下载、压缩、生成清单（临时脚本，跑完后可删）
// 用法：node scripts/batch-commons.js              # 跑全部 31 省
//       node scripts/batch-commons.js 320000 330000 # 只跑指定省
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PROXY = 'http://127.0.0.1:7897';
const UA = 'nanshan-walk-content-bot/1.0 (https://github.com/nanshanyibei/Bezier_curve_in_minapp)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function curlText(args) {
  return execFileSync('curl.exe', ['-s', '-L', '-m', '60', '-x', PROXY, '-A', UA].concat(args), { maxBuffer: 40 * 1024 * 1024 }).toString('utf8');
}

async function curlJson(url) {
  for (let i = 0; i < 5; i++) {
    const out = curlText([url]);
    if (out.trim().startsWith('{')) return JSON.parse(out);
    await sleep(4000 * (i + 1));
  }
  throw new Error('接口失败：' + url);
}

function isJpeg(file) {
  try { const b = fs.readFileSync(file); return b.length > 1024 && b[0] === 0xff && b[1] === 0xd8; } catch (e) { return false; }
}

function strip(html) {
  return String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function safeFile(name) {
  return name.replace(/[\\/:*?"<>|－—\-]/g, '_').replace(/\s+/g, '') + '.jpg';
}

const EXCLUDE_TOKENS = ['logo', 'map', 'flag', 'coat_of_arms', 'coatofarms', 'diagram', 'sketch', 'icon', 'stamp', 'postage_stamp', 'poster'];

async function searchCommons(term) {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json'
    + '&generator=search&gsrnamespace=6&gsrlimit=10'
    + '&gsrsearch=' + encodeURIComponent(term)
    + '&prop=imageinfo&iiprop=url|mime|size|extmetadata';
  try {
    const j = await curlJson(u);
    if (!j.query || !j.query.pages) return [];
    await sleep(800);
    return Object.values(j.query.pages).map((p) => {
      const ii = (p.imageinfo && p.imageinfo[0]) || {};
      const md = ii.extmetadata || {};
      return {
        title: p.title,
        index: p.index,
        mime: ii.mime,
        w: ii.width || 0,
        h: ii.height || 0,
        url: ii.url,
        page: ii.descriptionurl,
        license: strip(md.LicenseShortName && md.LicenseShortName.value),
        artist: strip(md.Artist && md.Artist.value),
        desc: strip(md.ImageDescription && md.ImageDescription.value).slice(0, 120),
      };
    }).filter((x) => x.mime === 'image/jpeg' || x.mime === 'image/png')
      .filter((x) => x.w > 600)
      .filter((x) => !EXCLUDE_TOKENS.some((tok) => (x.title + x.desc).toLowerCase().includes(tok)));
  } catch (e) {
    return [];
  }
}

// 为景区名生成搜索变体（中文名本身 + 关键子串）
function nameVariants(name) {
  const v = [name];
  // 常见后缀去掉
  v.push(name.replace(/旅游景区?|风景区|景区|文化旅游区|旅游区|度假旅游区$/, ''));
  // 「－－」分开的 3 段式景区取第一段（通常最有名）
  if (name.includes('－') || name.includes('—') || name.includes('-')) {
    const parts = name.split(/[－\-—]/).map((s) => s.trim()).filter(Boolean);
    parts.forEach((p) => v.push(p));
    if (parts[0]) v.push(parts[0].replace(/文化旅游区|景区|风景区|旅游区|旅游度假?区$/, ''));
  }
  // 组合名取最长关键词
  if (name.length > 8) {
    v.push(name.slice(0, Math.min(8, name.length)));
    v.push(name.slice(0, 4));
  }
  // 去掉重复、空串
  return [...new Set(v.map((x) => x.trim()).filter(Boolean))];
}

async function pickOneFromCandidates(name, candidates) {
  // candidates: [{term, list:[...]}]
  const scored = [];
  for (const g of candidates) {
    for (const c of g.list) {
      let score = 0;
      // 尺寸加分
      if (c.w >= 1200 && c.h >= 800) score += 5;
      else if (c.w >= 900 && c.h >= 600) score += 3;
      else score += 1;
      // 标题包含景区名关键词加分
      const key = name.replace(/景区|旅游|文化|度假|风景名胜/gi, '');
      if (c.title.includes(key.slice(0, 3)) || c.desc.includes(key.slice(0, 3))) score += 4;
      // 低 license（PD/CC0）也加分
      if (c.license && /public.?domain|cc0/i.test(c.license)) score += 2;
      // 去重：同一 title 只取一个
      scored.push({ score, term: g.term, ...c });
    }
  }
  const seen = new Set();
  const uniq = scored.filter((s) => { if (seen.has(s.title)) return false; seen.add(s.title); return true; });
  uniq.sort((a, b) => b.score - a.score || (a.index || 999) - (b.index || 999));
  return uniq[0] || null;
}

async function downloadAndCompress(prov, name, title) {
  const file = safeFile(name);
  const dir = path.join('content', 'images', prov);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, file);

  // 取 1280px 缩略图
  let thumb;
  try {
    const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&titles='
      + encodeURIComponent(title) + '&prop=imageinfo&iiprop=url&iiurlwidth=1280';
    const jj = await curlJson(u);
    const pages = Object.values(jj.query.pages);
    if (!pages[0] || !pages[0].imageinfo) throw new Error('无 imageinfo');
    thumb = pages[0].imageinfo[0].thumburl || pages[0].imageinfo[0].url;
  } catch (e) { return null; }
  await sleep(800);

  curlText(['-o', dest, thumb]);
  if (!isJpeg(dest)) { try { fs.unlinkSync(dest); } catch (e) {} return null; }

  // 调用 PowerShell 压缩
  try {
    execFileSync('powershell', [
      '-ExecutionPolicy', 'Bypass', '-File', 'scripts/compress-images.ps1', '-Dir', dir,
    ], { stdio: 'ignore', maxBuffer: 20 * 1024 * 1024 });
  } catch (e) { /* 压缩失败就原样用 */ }

  if (!fs.existsSync(dest)) return null;
  return { file, bytes: fs.statSync(dest).size };
}

async function processProv(prov) {
  const raw = fs.readFileSync('backup/wxcloud-import/attraction_details/p_' + prov + '.json', 'utf8').split(/\r?\n/).filter(Boolean)[0];
  const doc = JSON.parse(raw);
  const selected = [];
  const skipped = [];

  for (const spot of doc.spots) {
    if (spot.img) { selected.push({ name: spot.name, skip: true, reason: '已有图' }); continue; }
    const variants = nameVariants(spot.name);
    const groups = [];
    for (const v of variants) {
      const list = await searchCommons(v);
      if (list.length) groups.push({ term: v, list });
      if (groups.length >= 2) break; // 够了就停，省时间
    }
    if (!groups.length) { skipped.push({ name: spot.name, reason: '无候选' }); continue; }
    const pick = await pickOneFromCandidates(spot.name, groups);
    if (!pick) { skipped.push({ name: spot.name, reason: '候选不合格' }); continue; }

    const dl = await downloadAndCompress(prov, spot.name, pick.title);
    if (!dl) { skipped.push({ name: spot.name, reason: '下载/压缩失败' }); continue; }

    selected.push({
      name: spot.name,
      title: pick.title,
      term: pick.term,
      w: pick.w, h: pick.h,
      license: pick.license,
      artist: pick.artist,
      page: pick.page,
      file: dl.file,
      bytes: dl.bytes,
    });
    console.log('  ✓ ' + spot.name + ' -> ' + dl.file + ' (' + Math.round(dl.bytes / 1024) + 'KB) [' + pick.license + ']');
  }

  fs.writeFileSync('scripts/.sel-' + prov + '.json', JSON.stringify({ prov, updatedAt: Date.now(), selected, skipped }, null, 1), 'utf8');
  return { prov, done: selected.filter((s) => s.file).length, total: doc.spots.length, skipped: skipped.length };
}

(async () => {
  const targetProvs = process.argv.slice(2);
  const files = fs.readdirSync('backup/wxcloud-import/attraction_details').filter((f) => f.startsWith('p_') && f.endsWith('.json'));
  const provs = files
    .map((f) => f.replace('p_', '').replace('.json', ''))
    .filter((p) => !targetProvs.length || targetProvs.includes(p))
    .filter((p) => {
      const doc = JSON.parse(fs.readFileSync('backup/wxcloud-import/attraction_details/p_' + p + '.json', 'utf8').split(/\r?\n/)[0]);
      return doc.spots.some((s) => !s.img);
    });

  console.log('待处理省份：' + provs.length + ' -> ' + provs.join(', '));
  const summary = [];
  for (const prov of provs) {
    console.log('\n========== 处理 prov=' + prov + ' ==========');
    try {
      const r = await processProv(prov);
      summary.push(r);
    } catch (e) {
      console.log('!! prov=' + prov + ' 异常：' + e.message);
      summary.push({ prov, done: 0, total: 0, skipped: 0, err: e.message });
    }
    await sleep(1500);
  }
  console.log('\n========== 汇总 ==========');
  summary.sort((a, b) => b.done - a.done);
  summary.forEach((s) => console.log('  ' + s.prov + ': ' + s.done + '/' + s.total + ' 成功，跳过 ' + s.skipped + (s.err ? ' ERR:' + s.err : '')));
  const totalDone = summary.reduce((a, b) => a + b.done, 0);
  const totalTotal = summary.reduce((a, b) => a + b.total, 0);
  console.log('\n总计：' + totalDone + '/' + totalTotal);
})();
