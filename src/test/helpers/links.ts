// Symbolic links for tests. Windows: folder links are junctions (no privilege needed, resolved by `realpath`
// like a link); file symlinks need Developer Mode or elevation, so `makeLink` reports false instead of throwing.
import * as fs from 'node:fs';

export function makeLink(target: string, linkPath: string, kind: 'dir' | 'file'): boolean {
  try {
    if (kind === 'dir') {
      fs.symlinkSync(target, linkPath, process.platform === 'win32' ? 'junction' : 'dir');
    } else {
      fs.symlinkSync(target, linkPath, 'file');
    }
    return true;
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'EPERM' || code === 'EACCES' || code === 'UNKNOWN') {
      return false;
    }
    throw error;
  }
}
