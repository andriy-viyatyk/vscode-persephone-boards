// The per-board data folder `PERSEPHONE_BOARD_DATA` points at (not created here). Pure.
import { createHash } from 'node:crypto';
import * as nodePath from 'node:path';

export function boardDataPath(globalStorageRoot: string, boardId: string): string {
  const digest = createHash('sha256').update(boardId).digest('hex').slice(0, 16);
  return nodePath.join(globalStorageRoot, 'board-data', digest);
}
