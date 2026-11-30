const {execFileSync} = require('child_process');
const PROXY='http://127.0.0.1:7897';
const UA='nanshan-walk-content-bot/1.0';
function curl(a){return execFileSync('curl.exe',['-s','-L','-m','60','-x',PROXY,'-A',UA].concat(a),{maxBuffer:40*1024*1024}).toString('utf8');}
const u='https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=5&gsrsearch='+encodeURIComponent('Guangfu Ancient City filetype:bitmap')+'&prop=imageinfo&iiprop=url|mime|size';
console.log(curl([u]).slice(0,900));
