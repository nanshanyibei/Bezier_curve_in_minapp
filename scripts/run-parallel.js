// 多进程协调脚本：把剩余省份分成 N 组，同时起 N 个 batch-commons.js 实例并行处理
// 用法：node scripts/run-parallel.js 4  # 4 组并行
const fs = require('fs');
const { spawn } = require('child_process');

const PROVS = [
  '120000','130000','140000','150000','210000','220000','230000',
  '310000','320000','330000','340000','350000','360000','370000',
  '410000','420000','430000','440000','450000','460000',
  '500000','510000','520000','530000','540000',
  '610000','620000','630000','640000','650000',
].filter((p) => !fs.existsSync('scripts/.sel-' + p + '.json'));

const GROUPS = parseInt(process.argv[2] || '4', 10);
const groups = Array.from({ length: GROUPS }, () => []);
PROVS.forEach((p, i) => groups[i % GROUPS].push(p));

console.log('待处理：' + PROVS.length + ' 省，分 ' + GROUPS + ' 组');
groups.forEach((g, i) => console.log('  组' + i + ': ' + g.join(' ')));

const children = [];
for (let i = 0; i < GROUPS; i++) {
  if (!groups[i].length) continue;
  const c = spawn(process.execPath, ['scripts/batch-commons.js'].concat(groups[i]), {
    cwd: process.cwd(), stdio: 'inherit', env: Object.assign({}, process.env),
  });
  children.push({ idx: i, procs: c });
}

Promise.all(children.map(({ idx, procs }) => new Promise((res) => {
  procs.on('exit', (code) => { console.log('组' + idx + ' exit code=' + code); res(); });
}))).then(() => { console.log('\n全部完成'); });
