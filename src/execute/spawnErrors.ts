// Maps a failed spawn to a bridge failure with a fixed message. Pure: no `vscode` import.
// The Node message embeds the program's path, so it is logged by the caller and never forwarded.
import { BridgeFailure } from '../bridge/protocol';

export interface SpawnErrorContext {
  platform: NodeJS.Platform;
  shell: boolean;
  /** The command is a bare name (no separator): the one case where the Windows `.cmd` hint helps. */
  bare: boolean;
}

export function mapSpawnError(error: unknown, context: SpawnErrorContext): BridgeFailure {
  const code = (error as { code?: unknown } | null)?.code;
  switch (code) {
    case 'ENOENT':
      if (context.shell) {
        return new BridgeFailure('not-found', 'the shell was not found');
      }
      return new BridgeFailure(
        'not-found',
        context.platform === 'win32' && context.bare
          ? 'program not found (on Windows, programs such as npm are .cmd files: use shell: true)'
          : 'program not found',
      );
    case 'EACCES':
    case 'EPERM':
      return new BridgeFailure('io-error', 'the operating system refused to run the program');
    case 'EINVAL':
      return new BridgeFailure('invalid-params', 'the program cannot be started this way (scripts such as .cmd/.bat need shell: true)');
    case 'E2BIG':
    case 'ENAMETOOLONG':
      return new BridgeFailure('invalid-params', 'command line too long');
    case 'EMFILE':
    case 'EAGAIN':
    case 'ENFILE':
    case 'ENOMEM':
      return new BridgeFailure('limit-exceeded', 'the system has no resources left to start another process');
    default:
      return new BridgeFailure('io-error', 'the process could not be started');
  }
}
