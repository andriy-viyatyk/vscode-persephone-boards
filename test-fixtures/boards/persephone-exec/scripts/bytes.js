// Writes argv[2] bytes: byte i is i % 256.
const total = Number(process.argv[2] || 0);
const chunk = Buffer.alloc(Math.min(total, 65536));
let written = 0;
function pump() {
  while (written < total) {
    const size = Math.min(chunk.length, total - written);
    for (let i = 0; i < size; i++) {
      chunk[i] = (written + i) % 256;
    }
    written += size;
    if (!process.stdout.write(chunk.subarray(0, size))) {
      process.stdout.once('drain', pump);
      return;
    }
  }
}
pump();
