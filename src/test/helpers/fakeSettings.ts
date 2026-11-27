// A real settings service over a fake memento and in-memory secrets, for tests that build `BridgeServices`.
import { BoardSettingsService } from '../../settings/boardSettingsService';
import type { SecretsPort } from '../../settings/boardSettingsStore';
import { FakeMemento } from './fakeMemento';

export class FakeSecrets implements SecretsPort {
  readonly data = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.data.get(key);
  }
  async store(key: string, value: string): Promise<void> {
    this.data.set(key, value);
  }
  async delete(key: string): Promise<void> {
    this.data.delete(key);
  }
}

export function createFakeSettings(memento = new FakeMemento(), secrets = new FakeSecrets()): BoardSettingsService {
  return new BoardSettingsService(memento, secrets);
}
