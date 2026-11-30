// 从 .sel2-*.json 剔除选错的图（临时脚本）
const fs = require('fs');
const path = require('path');

const DROP = ['万佛湖风景区', '中华麋鹿园景区', '世界魔鬼城景区'];

for (const f of fs.readdirSync('scripts').filter((x) => x.startsWith('.sel2-') && x.endsWith('.json'))) {
  const p = 'scripts/' + f;
  const sel = JSON.parse(fs.readFileSync(p, 'utf8'));
  const keep = [];
  for (const s of sel.selected) {
    if (DROP.includes(s.name)) {
      console.log('剔除 ' + sel.prov + ' ' + s.name + ' (' + s.title + ')');
      const fp = path.join('content', 'images', sel.prov, s.file);
      if (fs.existsSync(fp)) fs.unlinkSync(fp);
      sel.skipped.push({ name: s.name, reason: '选图不符已剔除' });
    } else keep.push(s);
  }
  sel.selected = keep;
  fs.writeFileSync(p, JSON.stringify(sel, null, 1), 'utf8');
}
