// Prints a line every 50 ms for argv[2] milliseconds.
const until = Date.now() + Number(process.argv[2] || 5000);
const timer = setInterval(() => {
  console.log('tick');
  if (Date.now() > until) {
    clearInterval(timer);
  }
}, 50);
