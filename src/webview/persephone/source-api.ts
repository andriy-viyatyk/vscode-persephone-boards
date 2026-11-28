// `persephone.getFilePath` (contract 2.2, decision 9.10), a port of the `getFilePath` of Persephone's
// `board-shim/source-api.ts:256-268` without materialisation: only a `file:` document has a path, every other
// host (tab, view, untitled, virtual) gets `undefined`. Safe as the first call of a script. DOM-free.
import type { PersephoneFragment } from './types';

export const createSourceApi: PersephoneFragment = ({ whenHandshake }) => ({
  api: {
    async getFilePath(): Promise<string | undefined> {
      return (await whenHandshake()).filePath;
    },
  },
});
