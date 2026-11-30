// 按 manifest 从 Commons 下载图片（1280px 缩略图）到 content/images/<prov>/（临时脚本，用完删除）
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
    console.log('    (限流/异常，第 ' + (i + 1) + ' 次重试)');
    await sleep(5000 * (i + 1));
  }
  throw new Error('接口多次失败');
}

function isJpeg(file) {
  try {
    const b = fs.readFileSync(file);
    return b.length > 1024 && b[0] === 0xff && b[1] === 0xd8;
  } catch (e) { return false; }
}

function strip(html) {
  return String(html || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
}

function safeFile(name) {
  return name.replace(/[\\/:*?"<>|－—]/g, '_').replace(/\s+/g, '') + '.jpg';
}

(async () => {
  const manifestPath = process.env.MANIFEST || 'scripts/.image-manifest.json';
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const pickedPath = process.env.PICKED || 'scripts/.picked.json';
  const picked = [];
  for (const item of manifest) {
    const file = safeFile(item.name);
    const dir = path.join('content', 'images', item.prov);
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, file);

    let info;
    try {
      const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&titles='
        + encodeURIComponent(item.title) + '&prop=imageinfo&iiprop=url|size|extmetadata';
      const j = await curlJson(u);
      const p = Object.values(j.query.pages)[0];
      if (!p.imageinfo) throw new Error('标题不存在');
      info = p.imageinfo[0];
    } catch (e) {
      console.log('✗ ' + item.name + ' 元数据失败: ' + e.message);
      continue;
    }
    await sleep(1000);

    const md = info.extmetadata || {};
    const want = Math.min(info.width, 1280);
    let ok = false;
    for (const w of [want, 960, 800]) {
      let thumb;
      try {
        const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&titles='
          + encodeURIComponent(item.title) + '&prop=imageinfo&iiprop=url&iiurlwidth=' + w;
        const jj = await curlJson(u);
        thumb = Object.values(jj.query.pages)[0].imageinfo[0].thumburl;
      } catch (e) {
        await sleep(2000);
        continue;
      }
      await sleep(800);
      try { curlText(['-o', dest, thumb]); } catch (e) { await sleep(2000); continue; }
      if (isJpeg(dest)) { ok = true; break; }
    }

    if (!ok) { console.log('✗ ' + item.name + ' 下载失败'); continue; }

    picked.push({
      prov: item.prov,
      name: item.name,
      file,
      bytes: fs.statSync(dest).size,
      author: strip(md.Artist && md.Artist.value),
      license: strip(md.LicenseShortName && md.LicenseShortName.value),
      page: info.descriptionurl,
    });
    console.log('✓ ' + item.name + ' -> ' + file + ' (' + Math.round(fs.statSync(dest).size / 1024) + 'KB)');
    await sleep(1000);
  }
  fs.writeFileSync(pickedPath, JSON.stringify(picked, null, 1), 'utf8');
  console.log('\n完成 ' + picked.length + '/' + manifest.length);
})();
