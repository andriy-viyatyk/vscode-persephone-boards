// Writes argv[2] bytes of "a" to stdout, honouring back-pressure, then exits 0.
let left = Number(process.argv[2] || 0);
const chunk = Buffer.alloc(64 * 1024, 'a');
function pump() {
  while (left > 0) {
    const part = left >= chunk.length ? chunk : chunk.subarray(0, left);
    left -= part.length;
    if (!process.stdout.write(part)) {
      process.stdout.once('drain', pump);
      return;
    }
  }
}
pump();
