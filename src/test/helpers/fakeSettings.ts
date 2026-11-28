// A real settings service over a fake memento, for tests that build `BridgeServices`.
import { BoardSettingsService } from '../../settings/boardSettingsService';
import { FakeMemento } from './fakeMemento';

export function createFakeSettings(memento = new FakeMemento()): BoardSettingsService {
  return new BoardSettingsService(memento);
}
