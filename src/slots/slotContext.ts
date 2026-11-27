import { SLOTS, type SlotId } from './slotTable';

export type ContextKeySetter = (key: string, value: boolean) => Thenable<unknown> | Promise<unknown> | void;

/** Mirrors "slot has a choice" into the `when` context keys that show / hide the slot views. */
export class SlotContext {
  constructor(private readonly setKey: ContextKeySetter) {}

  async sync(filled: ReadonlySet<SlotId>): Promise<void> {
    await Promise.all(SLOTS.map((slot) => this.set(slot.id, filled.has(slot.id))));
  }

  async set(slot: SlotId, filled: boolean): Promise<void> {
    const definition = SLOTS.find((candidate) => candidate.id === slot);
    if (definition) {
      await this.setKey(definition.contextKey, filled);
    }
  }
}
