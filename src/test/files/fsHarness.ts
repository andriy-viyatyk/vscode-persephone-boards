// Shared fixtures of the `src/files` tests: a real temp folder (board root plus an outside folder), a hand-made grant
// with remembered paths, and a `BoardFileAccess` over the real `node:fs`.
import * as nodeFs from 'node:fs';
import * as nodeFsp from 'node:fs/promises';
import * as nodeOs from 'node:os';
import * as nodePath from 'node:path';
import { BoardFileAccess } from '../../files/boardFileAccess';
import type { EffectiveGrant } from '../../permissions/effectiveGrant';
import { SessionPicks } from '../../permissions/sessionPicks';
import { fakeGrant } from '../helpers/fakeGrant';

export interface Fixture {
  /** Canonical board folder. */
  board: string;
  /** Canonical folder next to it (outside the board). */
  outside: string;
  picks: SessionPicks;
  hosted: { path: string | undefined };
  grant: { value: EffectiveGrant };
  access: BoardFileAccess;
  setGrant(fileSystem: false | 'board' | 'full', folderGrants?: string[], fileGrants?: string[]): void;
  cleanup(): void;
}

export function makeFixture(fileSystem: false | 'board' | 'full' = 'board'): Fixture {
  const base = nodeFs.realpathSync.native(nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'pb-files-')));
  const board = nodePath.join(base, 'board');
  const outside = nodePath.join(base, 'outside');
  nodeFs.mkdirSync(board);
  nodeFs.mkdirSync(outside);
  const picks = new SessionPicks();
  const hosted: { path: string | undefined } = { path: undefined };
  const grant = { value: fakeGrant(fileSystem) };
  const access = new BoardFileAccess({
    boardRoot: () => board,
    grant: () => grant.value,
    picks,
    hostedFilePath: () => hosted.path,
    probe: { realpath: (path) => nodeFsp.realpath(path), stat: (path) => nodeFsp.stat(path) },
    platform: process.platform,
  });
  return {
    board,
    outside,
    picks,
    hosted,
    grant,
    access,
    setGrant: (mode, folderGrants = [], fileGrants = []) => {
      grant.value = { ...fakeGrant(mode), folderGrants, fileGrants };
    },
    cleanup: () => nodeFs.rmSync(base, { recursive: true, force: true }),
  };
}

export async function rejection(promise: Promise<unknown>): Promise<{ message: string; code?: unknown; boardCode?: unknown }> {
  try {
    await promise;
  } catch (error: unknown) {
    const record = error as { message: string; code?: unknown; boardCode?: unknown };
    return { message: record.message, code: record.code, boardCode: record.boardCode };
  }
  throw new Error('expected a rejection');
}
