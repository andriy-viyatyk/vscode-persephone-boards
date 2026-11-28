// One job: read `--workspace <path>` / `--workspace=<path>` from the bridge's arguments. Pure.

export function parseWorkspaceArg(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--workspace' && i + 1 < argv.length) {
      return argv[i + 1];
    }
    if (arg.startsWith('--workspace=')) {
      return arg.slice('--workspace='.length);
    }
  }
  return undefined;
}
