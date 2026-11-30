// 用 node 直接调用 tcb CLI，避免 PowerShell 传 JSON 参数的转义问题（临时脚本，用完删除）
const fs = require('fs');
const { execFileSync } = require('child_process');

const CLI = 'C:/nvm4w/nodejs/node_modules/@cloudbase/cli/bin/tcb';
const ENV = 'ai-walk-d6g6stcxs36a8e427';
const cmdFile = process.argv[2] || 'scripts/.mgo.json';

const payload = fs.readFileSync(cmdFile, 'utf8').trim();
JSON.parse(payload); // 先本地校验一下

try {
  const out = execFileSync(process.execPath, [CLI, 'db', 'nosql', 'execute', '-e', ENV, '--command', payload, '--json'], {
    stdio: ['ignore', 'pipe', 'pipe'],
    maxBuffer: 20 * 1024 * 1024,
  });
  console.log(out.toString('utf8'));
} catch (e) {
  console.log('STDOUT:', e.stdout ? e.stdout.toString('utf8') : '');
  console.log('STDERR:', e.stderr ? e.stderr.toString('utf8') : '');
  process.exit(1);
}
