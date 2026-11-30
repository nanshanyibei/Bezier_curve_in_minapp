// 第二轮：对仍缺图的景区用英文名/别名 + 中文变体重搜 Wikimedia Commons，下载并压缩（临时脚本）
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const PROXY = 'http://127.0.0.1:7897';
const UA = 'nanshan-walk-content-bot/1.0 (https://github.com/nanshanyibei/Bezier_curve_in_minapp)';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ALT = {
  '广府古城景区': ['Guangfu Ancient City', 'Guangfu Hebei'],
  '晋祠天龙山景区': ['Jinci Temple', 'Tianlong Mountain Taiyuan'],
  '云丘山景区': ['Yunqiu Mountain', 'Yunqiu Shan'],
  '太行山大峡谷八泉峡景区': ['Taihang Mountains gorge', 'Baquan Gorge'],
  '洪洞大槐树寻根祭祖园旅游景区': ['Hongtong Dahuaishu', 'Dahuaishu'],
  '红海滩风景廊道景区': ['Panjin Red Beach', 'Red Beach Liaoning'],
  '大安嫩江湾旅游区': ['Nenjiang River', 'Da\'an Jilin'],
  '前郭查干湖景区': ['Chagan Lake', 'Chagan Hu'],
  '高句丽文物古迹旅游景区': ['Goguryeo tombs', 'Gungnae'],
  '六鼎山文化旅游区': ['Liudingshan', 'Mount Liuding'],
  '伪满皇宫博物馆': ['Museum of the Imperial Palace of Manchukuo', 'Weiman Huanggong'],
  '扎龙生态旅游区': ['Zhalong Nature Reserve', 'Zhalong'],
  '林海奇石景区': ['Yichun stone forest', 'Tangwanghe'],
  '西沙明珠湖景区': ['Mingzhu Lake Shanghai', 'Chongming Mingzhu Lake'],
  '鼋头渚旅游风景区': ['Turtle Head Isle', 'Yuantouzhu'],
  '金山·焦山·北固山风景区': ['Jinshan Temple Zhenjiang', 'Jiaoshan Zhenjiang', 'Beigu Mountain'],
  '濠河风景区': ['Haohe River', 'Nantong moat'],
  '环球恐龙城休闲旅游区': ['China Dinosaur Park Changzhou', 'Dinosaur Park Changzhou'],
  '周庄古镇景区': ['Zhouzhuang', 'Zhouzhuang water town'],
  '中华麋鹿园景区': ['Dafeng Milu', 'Père David\'s deer Dafeng'],
  '周恩来故里景区': ['Zhou Enlai Memorial', 'Zhou Enlai Huaian'],
  '雁荡山风景区': ['Yandang Mountain', 'Yandangshan'],
  '天一阁·月湖景区': ['Tianyi Pavilion', 'Tianyi Ge Ningbo', 'Moon Lake Ningbo'],
  '根宫佛国文化旅游区': ['Gengong Foguo', 'Kaihua root carving'],
  '刘伯温故里景区': ['Liu Bowen', 'Wencheng Liu Ji'],
  '长江采石矶文化生态旅游区': ['Caishi Rock', 'Caishiji Ma\'anshan'],
  '万佛湖风景区': ['Wanfo Lake', 'Wanfo Hu'],
  '清源山风景名胜区': ['Qingyuan Mountain Quanzhou', 'Mount Qingyuan'],
  '龙虎山风景名胜区': ['Mount Longhu', 'Longhu Shan Jiangxi'],
  '三百山景区': ['Sanbai Mountain', 'Anyuan Sanbaishan'],
  '共和国摇篮景区': ['Ruijin Soviet', 'Chinese Soviet Republic Ruijin'],
  '周村古商城景区': ['Zhoucun', 'Zhoucun ancient town'],
  '奥帆海洋文化旅游区': ['Qingdao Olympic Sailing Center', 'Qingdao Olympic Sailing'],
  '萤火虫水洞·地下大峡谷旅游区': ['Underground Grand Canyon Shandong', 'Yishui underground'],
  '刘公岛景区': ['Liugong Island', 'Liugong Dao'],
  '崂山景区': ['Mount Lao', 'Laoshan'],
  '明故城三孔旅游区': ['Temple of Confucius Qufu', 'Confucius Cemetery Qufu'],
  '蓬莱阁-三仙山-八仙过海旅游区': ['Penglai Pavilion', 'Penglai Ge'],
  '威海华夏城景区': ['Huaxiacheng', 'Huaxia City Weihai'],
  '麻城龟峰山景区': ['Guifeng Mountain Macheng', 'Guifengshan'],
  '明显陵文化旅游景区': ['Xianling Tomb', 'Xianling Ming'],
  '木兰文化生态旅游区': ['Mulan Lake Wuhan', 'Mulan Tianchi'],
  '三峡大坝－屈原故里文化旅游区': ['Three Gorges Dam', 'Qu Yuan Zigui'],
  '黄鹤楼公园': ['Yellow Crane Tower', 'Huanghelou'],
  '东湖景区': ['East Lake Wuhan', 'Donghu Wuhan'],
  '清江画廊景区': ['Qingjiang Enshi', 'Qingjiang River Hubei'],
  '神农架生态旅游区': ['Shennongjia'],
  '神农溪纤夫文化旅游区': ['Shennong Stream', 'Shennongxi'],
  '矮寨·十八洞·德夯大峡谷景区': ['Aizhai Bridge', 'Dehang'],
  '海陵岛大角湾海上丝路旅游区': ['Hailing Island', 'Dajiaowan'],
  '长鹿旅游休博园': ['Changlu Shunde', 'Shunde Changlu'],
  '雁南飞茶田景区': ['Yannanfei', 'Meizhou tea plantation'],
  '观澜湖休闲旅游区': ['Mission Hills Golf', 'Guanlan Lake'],
  '独秀峰·靖江王城景区': ['Jingjiang Prince Palace', 'Solitary Beauty Peak Guilin'],
  '德天跨国瀑布景区': ['Detian Falls', 'Detian Waterfall'],
  '花山岩画景区': ['Huashan rock art', 'Zuojiang Huashan'],
  '程阳八寨景区': ['Chengyang bridge', 'Sanjiang Dong'],
  '黄姚古镇景区': ['Huangyao', 'Huangyao ancient town'],
  '涠洲岛南湾鳄鱼山景区': ['Weizhou Island', 'Weizhou Dao'],
  '百色起义纪念园景区': ['Baise Uprising', 'Baise memorial'],
  '两江四湖·象山景区': ['Elephant Trunk Hill', 'Xiangshan Guilin'],
  '青秀山风景名胜旅游区': ['Qingxiu Mountain', 'Qingxiushan'],
  '海南槟榔谷黎苗文化旅游区': ['Binglanggu', 'Betel Nut Valley Hainan'],
  '武陵山大裂谷景区': ['Wuling Mountain Great Rift Valley', 'Wulingshan Chongqing'],
  '濯水景区': ['Zhuoshui ancient town', 'Zhuoshui Chongqing'],
  '阿依河景区': ['Ayi River', 'Ayihe'],
  '万盛黑山谷-龙鳞石海风景区': ['Heishangu', 'Wansheng Chongqing'],
  '朱德故里景区': ['Zhu De memorial', 'Zhu De Langzhong'],
  '邓小平故里旅游区': ['Deng Xiaoping memorial', 'Deng Xiaoping Guang\'an'],
  '羌城旅游区': ['Qiang town Maoxian', 'Maoxian Qiang'],
  '安仁古镇景区': ['Anren Town', 'Anren Dayi'],
  '赤水丹霞旅游区': ['Chishui Danxia', 'Chishui'],
  '樟江景区': ['Zhangjiang Libo', 'Libo Guizhou'],
  '百里杜鹃景区': ['Baili Rhododendron', 'Puzhalun'],
  '金丝峡景区': ['Jinsi Gorge', 'Jinsixia'],
  '官鹅沟景区': ['Guaneigou', 'Guan\'egou'],
  '炳灵寺世界文化遗产旅游区': ['Bingling Temple', 'Bingling Si'],
  '冶力关旅游区': ['Yeliguan', 'Yeliguan Gansu'],
  '阿咪东索景区': ['Ami Dongsuo', 'Amidongsuo'],
  '世界魔鬼城景区': ['Urho Ghost City', 'Karamay yardang'],
  '金湖杨景区': ['Jinhuyang', 'Zepu Populus'],
};

function curlText(args) {
  return execFileSync('curl.exe', ['-s', '-L', '-m', '60', '-x', PROXY, '-A', UA].concat(args), { maxBuffer: 40 * 1024 * 1024 }).toString('utf8');
}

async function curlJson(url) {
  for (let i = 0; i < 5; i++) {
    try {
      const out = curlText([url]);
      if (out.trim().startsWith('{')) return JSON.parse(out);
    } catch (e) {}
    await sleep(4000 * (i + 1));
  }
  return null;
}

function isJpeg(file) {
  try {
    const b = fs.readFileSync(file);
    if (b.length < 1024) return false;
    const jpg = b[0] === 0xff && b[1] === 0xd8;
    const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    return jpg || png;
  } catch (e) { return false; }
}
const strip = (h) => String(h || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
const safeFile = (n) => n.replace(/[\\/:*?"<>|－—\-]/g, '_').replace(/\s+/g, '') + '.jpg';

const EXCLUDE = ['logo', 'map', 'flag', 'coat_of_arms', 'diagram', 'sketch', 'icon', 'stamp', 'poster', 'chart', 'seal', 'plan'];

async function search(term) {
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json'
    + '&generator=search&gsrnamespace=6&gsrlimit=15'
    + '&gsrsearch=' + encodeURIComponent(term + ' filetype:bitmap')
    + '&prop=imageinfo&iiprop=url|mime|size|extmetadata';
  const j = await curlJson(u);
  if (!j || !j.query || !j.query.pages) return [];
  await sleep(700);
  return Object.values(j.query.pages).map((p) => {
    const ii = (p.imageinfo && p.imageinfo[0]) || {};
    const md = ii.extmetadata || {};
    return {
      title: p.title.replace(/^File:/, ''),
      index: p.index,
      mime: ii.mime,
      w: ii.width || 0,
      h: ii.height || 0,
      license: strip(md.LicenseShortName && md.LicenseShortName.value),
      artist: strip(md.Artist && md.Artist.value),
      desc: strip(md.ImageDescription && md.ImageDescription.value).slice(0, 160),
      page: ii.descriptionurl,
    };
  }).filter((x) => (x.mime === 'image/jpeg' || x.mime === 'image/png') && x.w >= 1000 && x.h >= 600)
    .filter((x) => !EXCLUDE.some((t) => (x.title + ' ' + x.desc).toLowerCase().includes(t)));
}

function tokens(s) {
  return s.toLowerCase().split(/[^a-z0-9']+/).filter((t) => t.length >= 4);
}

async function download(prov, name, title) {
  const file = safeFile(name);
  const dir = path.join('content', 'images', prov);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, file);
  const u = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&titles='
    + encodeURIComponent('File:' + title) + '&prop=imageinfo&iiprop=url|mime&iiurlwidth=1280';
  const j = await curlJson(u);
  if (!j || !j.query || !j.query.pages) return null;
  const pg = Object.values(j.query.pages)[0];
  const ii = pg && pg.imageinfo && pg.imageinfo[0];
  if (!ii) return null;
  await sleep(600);
  try { curlText(['-o', dest, ii.thumburl || ii.url]); } catch (e) { return null; }
  if (!isJpeg(dest)) { try { fs.unlinkSync(dest); } catch (e) {} return null; }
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
    const pending = [];
    for (const name of byProv[prov]) pending.push(name);

    for (const name of pending) {
      const terms = (ALT[name] || []).concat([name.replace(/旅游景区?|风景名胜区|风景区|文化旅游区|旅游度假区|旅游区|景区$/g, '')]);
      let groups = [];
      for (const t of terms) {
        const list = await search(t);
        if (list.length) groups.push({ term: t, list });
        if (groups.length >= 2) break;
      }
      if (!groups.length) { sel.skipped.push({ name, reason: '无候选' }); console.log('  ✗ ' + prov + ' ' + name + ' 无候选'); continue; }

      const scored = [];
      for (const g of groups) {
        const tk = tokens(g.term);
        for (const c of g.list) {
          let score = 0;
          if (c.w >= 1600) score += 5; else if (c.w >= 1200) score += 4; else score += 2;
          const hay = (c.title + ' ' + c.desc).toLowerCase();
          const hit = tk.filter((t) => hay.includes(t)).length;
          score += hit * 4;
          if (hit === 0) score -= 6;
          if (/public.?domain|cc0/i.test(c.license || '')) score += 2;
          scored.push({ score, hit, term: g.term, ...c });
        }
      }
      scored.sort((a, b) => b.score - a.score || (a.index || 99) - (b.index || 99));
      const pick = scored[0];
      if (!pick || pick.score < 3) { sel.skipped.push({ name, reason: '候选不合格' }); console.log('  ✗ ' + prov + ' ' + name + ' 无合适图'); continue; }

      const dl = await download(prov, name, pick.title);
      if (!dl) { sel.skipped.push({ name, reason: '下载失败' }); console.log('  ✗ ' + prov + ' ' + name + ' 下载失败'); continue; }

      sel.selected.push({
        name, title: pick.title, term: pick.term, w: pick.w, h: pick.h,
        license: pick.license, artist: pick.artist, page: pick.page,
        file: dl.file, bytes: dl.bytes,
      });
      console.log('  ✓ ' + prov + ' ' + name + ' -> ' + dl.file + ' (' + Math.round(dl.bytes / 1024) + 'KB) [' + pick.license + ']');
    }

    fs.writeFileSync('scripts/.sel2-' + prov + '.json', JSON.stringify(sel, null, 1), 'utf8');
  }
  console.log('\n完成，结果写入 scripts/.sel2-*.json');
})();
