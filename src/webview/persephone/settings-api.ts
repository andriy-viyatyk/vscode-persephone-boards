// `persephone.settings.get/onChange` (contract 2.1), a port of Persephone's `board-shim/settings-api.ts`. DOM-free.
// The host event `settings.change` carries batches; the page unbatches to one callback per `{ id, value }`.
import { PERSEPHONE_METHODS, SETTINGS_CHANGE_EVENT } from '../../bridge/protocol';
import { toBoardError } from './errors';
import { Listeners } from './primitives';
import type { PersephoneFragment } from './types';

type SettingValue = string | number | boolean;

function isSettingValue(value: unknown): value is SettingValue {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

export const createSettingsApi: PersephoneFragment = ({ client, log }) => {
  const listeners = new Listeners<[{ id: string; value: SettingValue }]>('persephone.settings.onChange callback error:', {
    log: (...args) => log.error(...args),
  });
  client.onEvent(SETTINGS_CHANGE_EVENT, (data) => {
    const changes = (data as { changes?: unknown } | undefined)?.changes;
    if (!Array.isArray(changes)) {
      return;
    }
    for (const change of changes as { id?: unknown; value?: unknown }[]) {
      if (!change || typeof change.id !== 'string' || change.id.trim().length === 0 || !isSettingValue(change.value)) {
        continue;
      }
      listeners.emit({ id: change.id, value: change.value });
    }
  });
  return {
    api: {
      settings: {
        get: (id: string): Promise<SettingValue> =>
          client.request(PERSEPHONE_METHODS.settingsGet, { id }).then(
            (result) => {
              const value = (result as { value?: unknown } | undefined)?.value;
              if (isSettingValue(value)) {
                return value;
              }
              throw new Error('Malformed persephone.settings.get() response.');
            },
            (failure: unknown) => {
              throw toBoardError(failure);
            },
          ),
        onChange: (callback: (change: { id: string; value: SettingValue }) => void): (() => void) => listeners.add(callback),
      },
    },
  };
};
