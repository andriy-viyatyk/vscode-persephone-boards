// One job: wire the bridge to the process (argv, env, cwd, stdio, exit). Nothing else lives here.
// stdout carries only JSON-RPC lines; every log line goes to stderr.
import * as fs from 'fs';
import { registryDir } from '../windowEntry';
import { parseWorkspaceArg } from './bridgeArgs';
import { createBridge } from './bridgeCore';
import { relayToWindow } from './httpRelay';
import { readRegistry } from './registryReader';
import { createLineReader, writeMessage } from './stdioTransport';

/** Replaced by esbuild (`define`) with the extension version. */
declare const BRIDGE_VERSION: string | undefined;

function log(message: string): void {
  process.stderr.write(`[persephone-vscode] ${message}\n`);
}

function main(): void {
  const explicit = parseWorkspaceArg(process.argv.slice(2)) ?? (process.env.PERSEPHONE_VSCODE_WORKSPACE || undefined);
  const send = (message: unknown): void => writeMessage((text) => process.stdout.write(text), message);
  const bridge = createBridge({
    readRegistry: () => readRegistry(registryDir(), log),
    relay: relayToWindow,
    send,
    log,
    cwd: process.cwd(),
    explicitWorkspace: explicit,
    platform: process.platform,
    realpath: (value) => fs.realpathSync.native(value),
    serverVersion: typeof BRIDGE_VERSION === 'string' ? BRIDGE_VERSION : 'unknown',
  });
  const reader = createLineReader(
    (message) => {
      void bridge.handle(message);
    },
    send,
  );
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk: string) => reader.push(chunk));
  process.stdin.on('end', () => {
    reader.end();
    // Let in-flight relays finish writing; the client closed stdin, so nothing more arrives.
    setImmediate(() => process.exit(0));
  });
}

main();
