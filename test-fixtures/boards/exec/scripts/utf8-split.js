// Writes the three bytes of a euro sign in two writes, 100 ms apart.
const euro = Buffer.from('€');
process.stdout.write(euro.subarray(0, 1));
setTimeout(() => process.stdout.write(euro.subarray(1)), 100);
