// Adds each airport's time zone to app/data/airports.js. Needs: npm i tz-lookup. Run after build_data.py.
const fs = require('fs'), tz = require('tz-lookup'), f = process.argv[2]; global.window = {};
eval(fs.readFileSync(f, 'utf8')); window.AIRPORTS.forEach(a => { a[9] = tz(a[5], a[6]); });
fs.writeFileSync(f, 'window.AIRPORTS=' + JSON.stringify(window.AIRPORTS) + ';');
