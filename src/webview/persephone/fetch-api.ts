// `persephone.fetch` (contract 2.4): the fragment around `fetchWire.ts`. The browser objects come from `PersephoneDeps.fetchDom`.
import { createFetchWire } from './fetchWire';
import type { PersephoneFragment } from './types';

export const createFetchApi: PersephoneFragment = ({ client, fetchDom }) => ({
  api: { fetch: createFetchWire({ client, dom: fetchDom }) },
});
