// One job: the files and folders the user picked in a board's dialogs during this session. Lives in
// memory per board place and dies with a permission reset or a deny (Persephone drops them when the
// board is untrusted). Pure path logic over already canonical path strings: canonicalisation (realpath)
// is the caller's job (US-041).
import { isCaseInsensitive, isInside, type PathPlatform } from '../fs/boardPaths';

export class SessionPicks {
  private readonly files = new Set<string>();
  private readonly folders = new Set<string>();
  private readonly caseInsensitive: boolean;

  constructor(platform: PathPlatform = process.platform) {
    this.caseInsensitive = isCaseInsensitive(platform);
  }

  addFile(path: string): void {
    this.files.add(this.fold(path));
  }

  addFolder(path: string): void {
    this.folders.add(this.fold(path));
  }

  /** True when exactly this file was picked. */
  hasFile(path: string): boolean {
    return this.files.has(this.fold(path));
  }

  /** True when exactly this folder was picked (`rememberFolder` needs the pick itself, not something below it). */
  hasFolder(path: string): boolean {
    return this.folders.has(this.fold(path));
  }

  /** True when `path` is a picked folder or lies below one (separator boundary, so `/ws2` is not in `/ws`). */
  insideFolder(path: string): boolean {
    for (const folder of this.folders) {
      if (isInside(this.fold(path), folder, { caseInsensitive: this.caseInsensitive })) {
        return true;
      }
    }
    return false;
  }

  clear(): void {
    this.files.clear();
    this.folders.clear();
  }

  private fold(path: string): string {
    return this.caseInsensitive ? path.toLowerCase() : path;
  }
}
