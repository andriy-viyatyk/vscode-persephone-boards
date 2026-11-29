// Builds `window.persephone` from one fragment per file (Persephone's `composeApi`: getters kept, a duplicate key
// throws). To add a member group: write `<name>-api.ts` returning `{ api }` and add it to `FRAGMENTS`; each top-level
// key has exactly one owning fragment, so the duplicate check is the guard. DOM-free.
import { createActionsApi } from './actions-api';
import { createAiVisionApi } from './ai-vision-api';
import { createChromeApi } from './chrome-api';
import { createCoreApi } from './core-api';
import { createExecuteApi } from './execute-api';
import { createFetchApi } from './fetch-api';
import { createFilesApi } from './files-api';
import { createHostContentApi } from './host-content-api';
import { createI18nApi } from './i18n-api';
import { createPageApi } from './page-api';
import { composeApi } from './primitives';
import { createSettingsApi } from './settings-api';
import { createSourceApi } from './source-api';
import { createStorageApi } from './storage-api';
import { createThemesApi } from './themes-api';
import type { PersephoneDeps, PersephoneFragment } from './types';
import { createVarsApi } from './vars-api';

export const FRAGMENTS: readonly PersephoneFragment[] = [
  createCoreApi,
  createI18nApi,
  createStorageApi,
  createSettingsApi,
  createVarsApi,
  createActionsApi,
  createFilesApi,
  createExecuteApi,
  createFetchApi,
  createThemesApi,
  createSourceApi,
  createHostContentApi,
  createPageApi,
  createAiVisionApi,
  createChromeApi,
];

export function createPersephoneApi(deps: PersephoneDeps, fragments: readonly PersephoneFragment[] = FRAGMENTS): object {
  return composeApi(...fragments.map((fragment) => fragment(deps).api));
}
