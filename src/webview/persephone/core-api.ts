// `persephone.version` and `persephone.view` (contract 2.1): compiled-in constants.
import { PERSEPHONE_BRIDGE_VERSION } from '../../bridge/persephoneVersion';
import type { PersephoneFragment } from './types';

/** Secondary views are absent (contract section 3), so every page is the main view. */
export const PERSEPHONE_VIEW = 'main';

export const createCoreApi: PersephoneFragment = () => ({
  api: { version: PERSEPHONE_BRIDGE_VERSION, view: PERSEPHONE_VIEW },
});
