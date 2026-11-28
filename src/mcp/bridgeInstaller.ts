// One job: copy the bundled bridge script to a stable path (`~/.persephone-vscode/bin`) so an MCP config survives extension
// updates. Writes only when the content differs. No `vscode` import.
import * as fs from 'fs';
import * as path from 'path';
import { persephoneHomeDir } from './windowEntry';

export const BRIDGE_FILE_NAME = 'persephone-vscode-mcp.js';

export function bridgeInstallPath(): string {
  return path.join(persephoneHomeDir(), 'bin', BRIDGE_FILE_NAME);
}

/** Where the extension ships the bundle, relative to the extension folder. */
export function bridgeSourcePath(extensionPath: string): string {
  return path.join(extensionPath, 'dist', 'mcp', BRIDGE_FILE_NAME);
}

export interface InstallResult {
  path: string;
  changed: boolean;
}

export function installBridge(options: { sourcePath: string; targetPath: string; log?: (message: string) => void }): InstallResult {
  const { sourcePath, targetPath } = options;
  const log = options.log ?? (() => undefined);
  let source: Buffer;
  try {
    source = fs.readFileSync(sourcePath);
  } catch {
    log(`MCP bridge source is missing (${sourcePath}); run the compile step`);
    return { path: targetPath, changed: false };
  }
  try {
    if (fs.readFileSync(targetPath).equals(source)) {
      return { path: targetPath, changed: false };
    }
  } catch {
    // missing target: install
  }
  fs.mkdirSync(path.dirname(targetPath), { recursive: true, mode: 0o755 });
  const temp = `${targetPath}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temp, source, { mode: 0o755 });
    fs.renameSync(temp, targetPath);
  } catch (error) {
    try {
      fs.unlinkSync(temp);
    } catch {
      // nothing to clean
    }
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'EBUSY' || code === 'EPERM') {
      log(`MCP bridge is in use; keeping the installed copy (${targetPath})`);
      return { path: targetPath, changed: false };
    }
    throw error;
  }
  return { path: targetPath, changed: true };
}
