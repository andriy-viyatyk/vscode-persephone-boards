// Reads all of stdin and prints it as hex when stdin ends.
const parts = [];
process.stdin.on('data', (chunk) => parts.push(chunk));
process.stdin.on('end', () => process.stdout.write(Buffer.concat(parts).toString('hex')));
