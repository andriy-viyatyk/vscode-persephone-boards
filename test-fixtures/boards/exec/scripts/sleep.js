// Prints "ready", then stays alive for argv[2] milliseconds.
console.log('ready');
setTimeout(() => undefined, Number(process.argv[2] || 1000));
