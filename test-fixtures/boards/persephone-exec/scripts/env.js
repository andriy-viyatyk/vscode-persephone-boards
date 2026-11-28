const names = Object.keys(process.env);
console.log(JSON.stringify({
  data: process.env.PERSEPHONE_BOARD_DATA || null,
  runAsNode: process.env.ELECTRON_RUN_AS_NODE || null,
  noWarnings: process.env.NODE_NO_WARNINGS || null,
  internal: names.filter((name) => /^(VSCODE_|ELECTRON_)/.test(name) && name !== 'ELECTRON_RUN_AS_NODE'),
  own: process.env.MY_VAR || null,
  cwd: process.cwd(),
}));
