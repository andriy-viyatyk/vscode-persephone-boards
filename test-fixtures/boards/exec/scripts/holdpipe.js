// Exits at once while a grandchild keeps the inherited stdout / stderr pipes open for a few seconds.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const child = spawn(process.execPath, [path.join(__dirname, 'sleep.js'), '4000'], { stdio: 'inherit', env: process.env });
fs.writeFileSync(process.argv[2], String(child.pid));
child.unref();
