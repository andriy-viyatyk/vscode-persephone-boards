// Starts a long-running grandchild (same process tree, stdio not shared), writes its pid to argv[2], then waits.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const child = spawn(process.execPath, [path.join(__dirname, 'sleep.js'), '30000'], { stdio: 'ignore', env: process.env });
fs.writeFileSync(process.argv[2], String(child.pid));
console.log('ready');
setTimeout(() => undefined, 30000);
