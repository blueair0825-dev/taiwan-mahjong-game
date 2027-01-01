'use strict';
/* 大又很少變動的圖和聲音：網址後面不用遊戲版號，改用「檔案內容算出來的代號」。
   內容沒變，代號就不變，手機改版時不用重新下載。
   用法：換過下面任何一個檔案後跑 node tools/asset-versions.js，會把代號寫回用到它的地方。
   忘了跑，tests/run-tests.js 會擋下來。 */
var fs = require('fs'), path = require('path'), crypto = require('crypto');
var ROOT = path.join(__dirname, '..');
var ASSETS = ['tiles-data.js', 'birds.js', 'dogs.js', 'stairs-cries.js', 'boom-art.js', 'avalon-art.js', 'camel-assets.js', 'richman-assets.js'];
var USERS = ['index.html', 'sw.js', 'stairs-board.js', 'camel.js', 'richman.js'];
function code(f) { // 換行不算，免得不同電腦算出不同代號
  return 'a' + crypto.createHash('md5').update(fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n')).digest('hex').slice(0, 8);
}
function run() {
  USERS.forEach(function (u) {
    var p = path.join(ROOT, u), old = fs.readFileSync(p, 'utf8'), s = old;
    ASSETS.forEach(function (f) { s = s.replace(new RegExp('(' + f.replace('.', '\\.') + '\\?v=)[\\w-]+', 'g'), '$1' + code(f)); });
    if (s !== old) { fs.writeFileSync(p, s); console.log('已更新 ' + u); }
  });
}
module.exports = { ASSETS: ASSETS, USERS: USERS, code: code };
if (require.main === module) run();
