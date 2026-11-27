// Sample script for the Dev Tool Board. Plain CommonJS, no dependencies.
// Usage: ticker.js [--lines N] [--delay MS] [--fail]
'use strict';

const args = process.argv.slice(2);

function numberArg(name, fallback) {
  const i = args.indexOf(name);
  const value = i >= 0 ? Number(args[i + 1]) : NaN;
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

const lines = numberArg('--lines', 10);
const delay = numberArg('--delay', 400);
const fail = args.includes('--fail');

let step = 0;
const timer = setInterval(() => {
  step += 1;
  console.log(`step ${step}/${lines}  ${new Date().toISOString()}`);
  if (step % 4 === 0) {
    console.error(`warning: step ${step} took a while`);
  }
  if (step >= lines) {
    clearInterval(timer);
    if (fail) {
      console.error('error: the script was asked to fail');
      process.exitCode = 3;
    } else {
      console.log('done');
    }
  }
}, delay);
