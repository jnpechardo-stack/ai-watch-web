'use strict';
// Sets the offline-cache version in sw.js from the content of the app files, so installed apps always update.
// Run after any change: node test/stamp.js
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const ROOT = path.join(__dirname, '..'), SW = path.join(ROOT, 'sw.js');
function version() {
  const list = fs.readFileSync(SW, 'utf8').match(/const FILES = \[([\s\S]*?)\];/)[1].match(/'[^']+'/g).map((s) => s.slice(1, -1)).filter((f) => !f.endsWith('/')).sort();
  const h = crypto.createHash('sha256');
  for (const f of list) h.update(f).update(fs.readFileSync(path.join(ROOT, f)));
  return 'aiwatch-' + h.digest('hex').slice(0, 10);
}
if (require.main === module) {
  fs.writeFileSync(SW, fs.readFileSync(SW, 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = '${version()}';`));
  console.log(version());
}
module.exports = { version };
