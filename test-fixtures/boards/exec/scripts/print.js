// Prints what the child sees: argv, cwd, the runtime and the host-internal variables (one JSON line), then a stderr line.
const internal = Object.keys(process.env).filter((name) => /^(VSCODE_|ELECTRON_)/i.test(name));
process.stdout.write(
  JSON.stringify({
    argv: process.argv.slice(2),
    cwd: process.cwd(),
    electron: process.versions.electron || null,
    testVar: process.env.TEST_VAR || null,
    internal,
    runAsNode: process.env.ELECTRON_RUN_AS_NODE || null,
  }) + '\n',
);
process.stderr.write('to-stderr\n');
