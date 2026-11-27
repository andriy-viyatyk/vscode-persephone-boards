// Echoes stdin back as "got:<text>".
let data = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => (data += chunk));
process.stdin.on('end', () => process.stdout.write('got:' + data));
