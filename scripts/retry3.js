// 第四轮：对最后 20 个景区做定向英文关键词搜索（严格匹配，宁缺毋滥）（临时脚本）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PROXY = 'http://127.0.0.1:7897';
const UA = 'nanshan-walk-content-bot/1.0 (https://github.com/nanshanyibei/Bezier_curve_in_minapp)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TERMS = {
  '云丘山景区': ['Yunqiu Mountain', 'Yunqiu'],
  '太行山大峡谷八泉峡景区': ['Baquan Gorge', 'Baquanxia'],
  '六鼎山文化旅游区': ['Liuding Mountain', 'Liudingshan'],
  '林海奇石景区': ['Tangwanghe', 'Yichun stone forest'],
  '西沙明珠湖景区': ['Xisha Wetland Chongming', 'Mingzhu Lake Chongming'],
  '中华麋鹿园景区': ['Dafeng Milu', 'Milu Nature Reserve'],
  '根宫佛国文化旅游区': ['Kaihua root carving', 'Gengong Foguo'],
  '万佛湖风景区': ['Longhekou Reservoir', 'Wanfo Lake Anhui'],
  '萤火虫水洞·地下大峡谷旅游区': ['Yishui Underground Grand Canyon', 'Underground Grand Canyon Yishui'],
  '麻城龟峰山景区': ['Guifeng Mountain Macheng', 'Guifengshan Macheng'],
  '木兰文化生态旅游区': ['Mulan Mountain Wuhan', 'Mulan Lake Huangpi'],
  '长鹿旅游休博园': ['Changlu Shunde', 'Changlu Farm'],
  '濯水景区': ['Zhuoshui Ancient Town', 'Zhuoshui Qianjiang'],
  '阿依河景区': ['Ayi River Pengshui', 'Ayihe'],
  '百里杜鹃景区': ['Baili Rhododendron', 'Baili Azalea'],
  '金丝峡景区': ['Jinsi Gorge', 'Jinsixia'],
  '官鹅沟景区': ['Guanegou', 'Guan\'egou Tanchang'],
  '冶力关旅游区': ['Yeliguan', 'Yeliguan Lintan'],
  '世界魔鬼城景区': ['Urho Ghost City', 'Urho yardang'],
  '金湖杨景区': ['Zepu Jinhuyang', 'Jinhuyang'],
};

function curlText(args) {
  return execFileSync('curl.exe', ['-s', '-L', '-m', '60', '-x', PROXY, '-A', UA].concat(args), { maxBuffer: 40 * 1024 * 1024 }).toString('utf8');
}
async function curlJson(url) {
  for (let i = 0; i < 4; i++) {
    try { const o = curlText([url]); if (o.trim().startsWith('{')) return JSON.parse(o); } catch (e) {}
    await sleep(3000 * (i + 1));
  }
  return null;
}
const strip = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const safeFile = (n) => n.replace(/[\\/:*?"<>|－—\-]/g, '_').replace(/\s+/g, '') + '.jpg';
const BAD = /logo|map|flag|coat_of_arms|diagram|sketch|icon|stamp|poster|chart|seal|plan|scheme|noimage|disambig/i;

function validImage(f) {
  try {
    const b = fs.readFileSync(f);
    if (b.length < 1024) return false;
    return (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50);
  } catch (e) { return false; }
}

async function search(term) {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=20'
    + '&gsrsearch=' + encodeURIComponent(term + ' filetype:bitmap')
    + '&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1280';
  const j = await curlJson(u);
  if (!j || !j.query || !j.query.pages) return [];
  await sleep(600);
  return Object.values(j.query.pages).map((p) => {
    const ii = (p.imageinfo && p.imageinfo[0]) || {};
    const md = ii.extmetadata || {};
    return {
      title: p.title.replace(/^File:/, ''), index: p.index || 99, mime: ii.mime,
      w: ii.width || 0, h: ii.height || 0,
      license: strip(md.LicenseShortName && md.LicenseShortName.value),
      artist: strip(md.Artist && md.Artist.value),
      desc: strip(md.ImageDescription && md.ImageDescription.value).slice(0, 200),
      page: ii.descriptionurl, thumb: ii.thumburl || ii.url,
    };
  }).filter((x) => (x.mime === 'image/jpeg' || x.mime === 'image/png') && x.w >= 1000 && x.h >= 600)
    .filter((x) => !BAD.test(x.title + ' ' + x.desc));
}

async function download(prov, name, src) {
  const file = safeFile(name);
  const dir = path.join('content', 'images', prov);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, file);
  try { curlText(['-o', dest, src]); } catch (e) { return null; }
  if (!validImage(dest)) { try { fs.unlinkSync(dest); } catch (e) {} return null; }
  try { execFileSync('powershell', ['-ExecutionPolicy', 'Bypass', '-File', 'scripts/.compress-one.ps1', '-File', dest], { stdio: 'ignore', maxBuffer: 10 * 1024 * 1024 }); } catch (e) {}
  if (!fs.existsSync(dest)) return null;
  return { file, bytes: fs.statSync(dest).size };
}

(async () => {
  const missing = JSON.parse(fs.readFileSync('scripts/.missing.json', 'utf8'));
  const doneNames = new Set();
  for (const f of fs.readdirSync('scripts').filter((x) => x.startsWith('.sel2-') && x.endsWith('.json'))) {
    JSON.parse(fs.readFileSync('scripts/' + f, 'utf8')).selected.forEach((s) => doneNames.add(s.name));
  }
  const provOf = {};
  missing.forEach((m) => { provOf[m.name] = m.adcode; });

  const provSels = {};
  for (const name of Object.keys(TERMS)) {
    if (doneNames.has(name)) continue;
    const prov = provOf[name];
    if (!prov) continue;
    provSels[prov] = provSels[prov] || { prov, updatedAt: Date.now(), selected: [], skipped: [] };
    const sel = provSels[prov];

    let best = null;
    for (const t of TERMS[name]) {
      const list = await search(t);
      const tk = t.toLowerCase().split(/[^a-z0-9']+/).filter((x) => x.length >= 5);
      const hits = list.filter((c) => {
        const hay = (c.title + ' ' + c.desc).toLowerCase();
        return tk.some((k) => hay.includes(k));
      });
      if (!hits.length) continue;
      hits.sort((a, b) => (b.w >= 1600 ? 1 : 0) - (a.w >= 1600 ? 1 : 0) || a.index - b.index);
      best = hits[0];
      if (best) break;
    }

    if (!best) { sel.skipped.push({ name, reason: '严格匹配无结果' }); console.log('  ✗ ' + prov + ' ' + name); continue; }
    const dl = await download(prov, name, best.thumb);
    if (!dl) { sel.skipped.push({ name, reason: '下载失败' }); console.log('  ✗ ' + prov + ' ' + name + ' 下载失败'); continue; }

    sel.selected.push({
      name, title: best.title, term: best.title, w: best.w, h: best.h,
      license: best.license, artist: best.artist, page: best.page, file: dl.file, bytes: dl.bytes,
    });
    console.log('  ✓ ' + prov + ' ' + name + ' <- ' + best.title + ' (' + Math.round(dl.bytes / 1024) + 'KB) [' + best.license + ']');
  }

  for (const prov of Object.keys(provSels)) {
    fs.writeFileSync('scripts/.sel3-' + prov + '.json', JSON.stringify(provSels[prov], null, 1), 'utf8');
  }
  console.log('\n第四轮完成');
})();
