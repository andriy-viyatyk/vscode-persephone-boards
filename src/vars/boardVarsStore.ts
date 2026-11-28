// One job: the per-board secrets and connection data behind `persephone.var.*`. One SecretStorage secret per
// namespace (`persephoneBoards.vars.<board id>`) holds JSON `{ [profile]: { [name]: string } }`; SecretStorage cannot
// list keys, so `list` reads the secret. Profile is `env || "default"`. Takes a port so tests can fake it.
// Failures are coded `board-vars-unavailable` (Persephone's `.code`); a corrupt secret is never overwritten.
import { BridgeFailure } from '../bridge/protocol';

export const VARS_SECRET_PREFIX = 'persephoneBoards.vars.';
export const VARS_UNAVAILABLE = 'board-vars-unavailable';
/** One namespace's secret may hold at most 1 MiB of JSON. */
export const MAX_VARS_BYTES = 1024 * 1024;
export const DEFAULT_PROFILE = 'default';

/** The part of `vscode.SecretStorage` the store uses. */
export interface SecretsPort {
  get(key: string): Thenable<string | undefined>;
  store(key: string, value: string): Thenable<void>;
  delete(key: string): Thenable<void>;
}

type Profile = Record<string, string>;
type Namespace = Record<string, Profile>;

function unavailable(message: string): BridgeFailure {
  return new BridgeFailure('io-error', message, VARS_UNAVAILABLE);
}

const LOAD_FAILED = 'Failed to load the board environment variables.';
const SAVE_FAILED = 'Failed to save the board environment variables.';

function emptyRecord<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

/** Rebuilds the parsed JSON on null-prototype objects, or `undefined` when its shape is wrong. */
function toNamespace(parsed: unknown): Namespace | undefined {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return undefined;
  }
  const namespace = emptyRecord<Profile>();
  for (const [profileName, rawProfile] of Object.entries(parsed)) {
    if (!rawProfile || typeof rawProfile !== 'object' || Array.isArray(rawProfile)) {
      return undefined;
    }
    const profile = emptyRecord<string>();
    for (const [name, value] of Object.entries(rawProfile)) {
      if (typeof value !== 'string') {
        return undefined;
      }
      profile[name] = value;
    }
    namespace[profileName] = profile;
  }
  return namespace;
}

function profileOf(env: string | undefined): string {
  return env || DEFAULT_PROFILE;
}

export class BoardVarsStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  constructor(private readonly secrets: SecretsPort) {}

  get(namespace: string, name: string, env?: string): Promise<string | undefined> {
    return this.enqueue(namespace, async () => (await this.load(namespace))[profileOf(env)]?.[name]);
  }

  set(namespace: string, name: string, value: string, env?: string): Promise<void> {
    return this.enqueue(namespace, async () => {
      const data = await this.load(namespace);
      const profile = profileOf(env);
      const entries = data[profile] ?? (data[profile] = emptyRecord<string>());
      entries[name] = value;
      await this.save(namespace, data);
    });
  }

  /** Names in the profile, insertion order. */
  list(namespace: string, env?: string): Promise<string[]> {
    return this.enqueue(namespace, async () => Object.keys((await this.load(namespace))[profileOf(env)] ?? {}));
  }

  delete(namespace: string, name: string, env?: string): Promise<void> {
    return this.enqueue(namespace, async () => {
      const data = await this.load(namespace);
      const profile = profileOf(env);
      const entries = data[profile];
      if (!entries || !Object.prototype.hasOwnProperty.call(entries, name)) {
        return;
      }
      delete entries[name];
      if (Object.keys(entries).length === 0) {
        delete data[profile];
      }
      await this.save(namespace, data);
    });
  }

  private async load(namespace: string): Promise<Namespace> {
    let text: string | undefined;
    try {
      text = await this.secrets.get(VARS_SECRET_PREFIX + namespace);
    } catch {
      throw unavailable(LOAD_FAILED);
    }
    if (text === undefined || text === '') {
      return emptyRecord<Profile>();
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw unavailable(LOAD_FAILED);
    }
    const data = toNamespace(parsed);
    if (!data) {
      throw unavailable(LOAD_FAILED);
    }
    return data;
  }

  private async save(namespace: string, data: Namespace): Promise<void> {
    const text = JSON.stringify(data);
    if (new TextEncoder().encode(text).length > MAX_VARS_BYTES) {
      throw unavailable(`Board environment variables exceed the ${MAX_VARS_BYTES}-byte limit.`);
    }
    try {
      if (Object.keys(data).length === 0) {
        await this.secrets.delete(VARS_SECRET_PREFIX + namespace);
      } else {
        await this.secrets.store(VARS_SECRET_PREFIX + namespace, text);
      }
    } catch {
      throw unavailable(SAVE_FAILED);
    }
  }

  /** Serialises every operation of one namespace (reads wait for earlier writes). */
  private enqueue<T>(namespace: string, task: () => Promise<T>): Promise<T> {
    const previous = this.queues.get(namespace) ?? Promise.resolve();
    const run = previous.then(task, task);
    const tail = run.catch(() => undefined);
    this.queues.set(namespace, tail);
    void tail.then(() => {
      if (this.queues.get(namespace) === tail) {
        this.queues.delete(namespace);
      }
    });
    return run;
  }
}
