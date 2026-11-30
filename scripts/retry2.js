// 第三轮：用中文维基百科条目配图（pageimages）+ Commons 分类检索补最后 24 个（临时脚本）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PROXY = 'http://127.0.0.1:7897';
const UA = 'nanshan-walk-content-bot/1.0 (https://github.com/nanshanyibei/Bezier_curve_in_minapp)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EXTRA = {
  '云丘山景区': ['云丘山', 'Yunqiu Shan'],
  '太行山大峡谷八泉峡景区': ['八泉峡', 'Baquanxia', '太行山大峡谷'],
  '六鼎山文化旅游区': ['六鼎山', 'Liudingshan'],
  '林海奇石景区': ['汤旺河石林', '林海奇石'],
  '西沙明珠湖景区': ['明珠湖', '崇明西沙湿地'],
  '濠河风景区': ['濠河', '南通濠河'],
  '中华麋鹿园景区': ['大丰麋鹿国家级自然保护区', '麋鹿'],
  '根宫佛国文化旅游区': ['根宫佛国', '开化根雕'],
  '万佛湖风景区': ['万佛湖', '龙河口水库'],
  '三百山景区': ['三百山', '安远三百山'],
  '共和国摇篮景区': ['瑞金革命遗址', '中华苏维埃共和国'],
  '萤火虫水洞·地下大峡谷旅游区': ['地下大峡谷', '沂水地下大峡谷'],
  '麻城龟峰山景区': ['龟峰山', '麻城龟峰山'],
  '木兰文化生态旅游区': ['木兰山', '木兰湖'],
  '长鹿旅游休博园': ['长鹿', '顺德长鹿'],
  '濯水景区': ['濯水古镇', '濯水'],
  '阿依河景区': ['阿依河', '彭水阿依河'],
  '百里杜鹃景区': ['百里杜鹃', '普底'],
  '金丝峡景区': ['金丝峡', '金丝大峡谷'],
  '官鹅沟景区': ['官鹅沟', '宕昌官鹅沟'],
  '冶力关旅游区': ['冶力关', '临潭冶力关'],
  '阿咪东索景区': ['阿咪东索', '祁连县'],
  '世界魔鬼城景区': ['魔鬼城', '乌尔禾魔鬼城', 'Urho Ghost City'],
  '金湖杨景区': ['金湖杨', '泽普金湖杨'],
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
const OK_LICENSE = /^(cc0|cc by(-sa)? [0-9.]+|cc by(-sa)?|public domain|pd|gfdl)/i;

function validImage(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.length < 1024) return false;
    return (b[0] === 0xff && b[1] === 0xd8) || (b[0] === 0x89 && b[1] === 0x50);
  } catch (e) { return false; }
}

// 从中文维基条目拿配图文件名
async function wikiPageImage(term) {
  const u = 'https://zh.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages&piprop=name&titles=' + encodeURIComponent(term);
  const j = await curlJson(u);
  if (!j || !j.query || !j.query.pages) return null;
  for (const p of Object.values(j.query.pages)) {
    if (p.pageimage) return 'File:' + p.pageimage;
  }
  return null;
}

// 从中文维基条目正文里找第一张 Commons 图片
async function wikiFirstImage(term) {
  const u = 'https://zh.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=images&imlimit=30&titles=' + encodeURIComponent(term);
  const j = await curlJson(u);
  if (!j || !j.query || !j.query.pages) return null;
  for (const p of Object.values(j.query.pages)) {
    const list = (p.images || []).map((x) => x.title);
    const cand = list.find((t) => /\.(jpg|jpeg|png)$/i.test(t) && !/commons-logo|wiki|icon|symbol|disambig|question|edit|ambox|nuvola|emblem|map|locator/i.test(t));
    if (cand) return cand;
  }
  return null;
}

// 用 Commons 分类找图
async function categoryImages(cat) {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=categorymembers&gcmtitle='
    + encodeURIComponent('Category:' + cat) + '&gcmtype=file&gcmlimit=20&prop=imageinfo&iiprop=url|mime|size|extmetadata';
  const j = await curlJson(u);
  if (!j || !j.query || !j.query.pages) return [];
  return Object.values(j.query.pages).map((p) => ({ title: p.title, w: p.imageinfo && p.imageinfo[0].width || 0, h: p.imageinfo && p.imageinfo[0].height || 0 }));
}

// 取 Commons 文件授权信息
async function commonsInfo(fileTitle) {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&titles=' + encodeURIComponent(fileTitle)
    + '&prop=imageinfo&iiprop=url|mime|size|extmetadata&iiurlwidth=1280';
  const j = await curlJson(u);
  if (!j || !j.query || !j.query.pages) return null;
  const pg = Object.values(j.query.pages)[0];
  const ii = pg && pg.imageinfo && pg.imageinfo[0];
  if (!ii) return null;
  const md = ii.extmetadata || {};
  const license = strip(md.LicenseShortName && md.LicenseShortName.value);
  return {
    title: fileTitle.replace(/^File:/, ''),
    license,
    artist: strip(md.Artist && md.Artist.value),
    page: ii.descriptionurl,
    w: ii.width || 0,
    h: ii.height || 0,
    thumb: ii.thumburl || ii.url,
    mime: ii.mime,
  };
}

async function download(prov, name, info) {
  const file = safeFile(name);
  const dir = path.join('content', 'images', prov);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, file);
  try { curlText(['-o', dest, info.thumb]); } catch (e) { return null; }
  if (!validImage(dest)) { try { fs.unlinkSync(dest); } catch (e) {} return null; }
  try {
    execFileSync('powershell', ['-ExecutionPolicy', 'Bypass', '-File', 'scripts/.compress-one.ps1', '-File', dest], { stdio: 'ignore', maxBuffer: 10 * 1024 * 1024 });
  } catch (e) {}
  if (!fs.existsSync(dest)) return null;
  return { file, bytes: fs.statSync(dest).size };
}

(async () => {
  const missing = JSON.parse(fs.readFileSync('scripts/.missing.json', 'utf8'));
  const byProv = {};
  missing.forEach((m) => { (byProv[m.adcode] = byProv[m.adcode] || []).push(m.name); });

  for (const prov of Object.keys(byProv)) {
    const sel = { prov, updatedAt: Date.now(), selected: [], skipped: [] };
    for (const name of byProv[prov]) {
      const terms = (EXTRA[name] || []).concat([name.replace(/旅游景区?|风景名胜区|风景区|文化旅游区|旅游度假区|旅游区|景区$/g, '')]);
      let info = null;

      // 策略1：中文维基条目配图
      for (const t of terms) {
        let ft = await wikiPageImage(t);
        if (!ft) ft = await wikiFirstImage(t);
        if (!ft) continue;
        const ci = await commonsInfo(ft);
        if (ci && ci.w >= 800 && OK_LICENSE.test(ci.license)) { info = ci; break; }
      }

      // 策略2：Commons 分类
      if (!info) {
        for (const t of terms) {
          const files = await categoryImages(t);
          const big = files.filter((f) => f.w >= 1000 && /\.(jpg|jpeg|png)$/i.test(f.title));
          if (!big.length) continue;
          const ci = await commonsInfo(big[0].title);
          if (ci && OK_LICENSE.test(ci.license)) { info = ci; break; }
        }
      }

      if (!info) { sel.skipped.push({ name, reason: '无合适图' }); console.log('  ✗ ' + prov + ' ' + name); continue; }

      const dl = await download(prov, name, info);
      if (!dl) { sel.skipped.push({ name, reason: '下载失败' }); console.log('  ✗ ' + prov + ' ' + name + ' 下载失败'); continue; }

      sel.selected.push({
        name, title: info.title, term: info.title, w: info.w, h: info.h,
        license: info.license, artist: info.artist, page: info.page,
        file: dl.file, bytes: dl.bytes,
      });
      console.log('  ✓ ' + prov + ' ' + name + ' <- ' + info.title + ' (' + Math.round(dl.bytes / 1024) + 'KB) [' + info.license + ']');
    }
    fs.writeFileSync('scripts/.sel2-' + prov + '.json', JSON.stringify(sel, null, 1), 'utf8');
  }
  console.log('\n第三轮完成');
})();
