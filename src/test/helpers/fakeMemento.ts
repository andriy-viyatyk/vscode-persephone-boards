export class FakeMemento {
  readonly data = new Map<string, unknown>();
  updates = 0;
  get<T>(key: string, defaultValue?: T): T | undefined {
    return this.data.has(key) ? (structuredClone(this.data.get(key)) as T) : defaultValue;
  }
  async update(key: string, value: unknown): Promise<void> {
    this.updates++;
    await new Promise((resolve) => setTimeout(resolve, 2));
    this.data.set(key, structuredClone(value));
  }
}
