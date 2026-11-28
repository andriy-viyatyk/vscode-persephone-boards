// One job: answer "what may this board use now" (`effective`) and run the trust prompt that creates
// grants (`ensure`). Prompts are serialized (one modal at a time) and coalesced per board place and
// request hash. Denies live for the session only. No `vscode` runtime import: prompts, toasts and the
// Workspace Trust state are injected.
import type * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { describeRequest, type PrivilegedRequest } from '../board/boardPermissions';
import { computeEffectiveGrant, type EffectiveGrant } from './effectiveGrant';
import { GrantStore, grantKeyFor, requestHash, type ListedGrant } from './grantStore';
import { SessionPicks } from './sessionPicks';
import type { PromptFn, ToastFn } from './trustPrompt';
import { toastMessage } from './trustPromptText';
import type { TrustState } from './workspaceTrust';

/**
 * How `ensure` behaves when the board has a privileged request nobody answered yet.
 * - `ask`: modal; a session deny is respected (no repeat modal).
 * - `ask-again`: modal even after a session deny (a user-initiated open).
 * - `toast`: no modal; a non-modal message with a "Review..." action.
 * - `silent`: nothing.
 */
export type EnsureMode = 'ask' | 'ask-again' | 'toast' | 'silent';

/** A permission change. `reloadMode` set means open panels of matching boards must reload. */
export interface PermissionChange {
  matches(entry: BoardEntry): boolean;
  reloadMode?: EnsureMode;
}

export type ResetTarget = BoardEntry | 'all' | { grantKey: string };

export interface DeniedBoard {
  grantKey: string;
  entry: BoardEntry;
}

export interface PermissionServiceOptions {
  store: GrantStore;
  trust: TrustState;
  prompt: PromptFn;
  toast: ToastFn;
  log: { info(message: string): void; warn(message: string): void };
}

const REVIEW_ACTION = 'Review...';

export class PermissionService implements vscode.Disposable {
  private readonly denied = new Map<string, { hash: string; entry: BoardEntry }>();
  private readonly sessionPicks = new Map<string, SessionPicks>();
  private readonly toasted = new Set<string>();
  private readonly pending = new Map<string, Promise<void>>();
  private readonly listeners = new Set<(change: PermissionChange) => unknown>();
  private readonly trustSubscription: vscode.Disposable;
  private tail: Promise<unknown> = Promise.resolve();

  readonly onDidChange: vscode.Event<PermissionChange> = (listener, thisArgs, disposables) => {
    const bound = (change: PermissionChange): unknown => listener.call(thisArgs, change);
    this.listeners.add(bound);
    const subscription = { dispose: () => void this.listeners.delete(bound) };
    disposables?.push(subscription);
    return subscription;
  };

  constructor(private readonly options: PermissionServiceOptions) {
    // Trust granted: workspace boards may now use their grants; reload open ones, with a toast (not a
    // modal) for any that were never answered.
    this.trustSubscription = options.trust.onDidGrantTrust(() =>
      this.fire({ matches: (entry) => entry.source === 'workspace', reloadMode: 'toast' }),
    );
  }

  /** Synchronous, evaluated on every bridge call and at every page build. */
  effective(entry: BoardEntry): EffectiveGrant {
    return computeEffectiveGrant(
      entry,
      this.options.store.get(entry),
      this.options.trust.isTrusted(),
      this.denied.get(grantKeyFor(entry))?.hash,
    );
  }

  /**
   * The files and folders the user picked in this board's dialogs this session (one set per board
   * place, in memory). Cleared by `reset` and by a Deny. US-041 calls this and `GrantStore` path grants:
   * remembered folder grants are read + list only, file grants read + write that exact file.
   * Canonicalisation (realpath) is the caller's job: this takes canonical strings.
   */
  picks(entry: BoardEntry): SessionPicks {
    const key = grantKeyFor(entry);
    let picks = this.sessionPicks.get(key);
    if (!picks) {
      picks = new SessionPicks();
      this.sessionPicks.set(key, picks);
    }
    return picks;
  }

  /**
   * Remembers a canonical folder (read + list) or file (read + write) for this board place. Resolves false (nothing
   * stored) when the place has no grant record or reached the cap. Fires a change without a reload so open watches re-check.
   */
  async rememberPath(entry: BoardEntry, kind: 'folder' | 'file', canonicalPath: string): Promise<boolean> {
    const stored =
      kind === 'folder' ? await this.options.store.addFolderGrant(entry, canonicalPath) : await this.options.store.addFileGrant(entry, canonicalPath);
    if (stored) {
      const grantKey = grantKeyFor(entry);
      this.fire({ matches: (candidate) => grantKeyFor(candidate) === grantKey });
    }
    return stored;
  }

  /** Called before a board page is built. Never opens a modal in `toast` / `silent` mode. */
  async ensure(entry: BoardEntry, mode: EnsureMode): Promise<void> {
    if (mode === 'silent') {
      return;
    }
    const grant = this.effective(entry);
    const askable = grant.state === 'ungranted' || (grant.state === 'denied' && mode === 'ask-again');
    if (!askable) {
      return;
    }
    if (mode === 'toast') {
      this.toastOnce(entry, grant.request);
      return;
    }
    await this.askOnce(entry, grant.request);
  }

  /** Reset one board, one stored grant key, or everything. Open panels reload silently. */
  async reset(target: ResetTarget): Promise<void> {
    if (target === 'all') {
      await this.options.store.clearAll();
      this.denied.clear();
      this.clearPicks();
      this.toasted.clear();
      this.options.log.info('Permissions reset for all boards');
      this.fire({ matches: () => true, reloadMode: 'silent' });
      return;
    }
    const grantKey = 'grantKey' in target ? target.grantKey : grantKeyFor(target);
    await this.options.store.clearKey(grantKey);
    this.denied.delete(grantKey);
    this.clearPicks(grantKey);
    for (const key of [...this.toasted]) {
      if (key.startsWith(`${grantKey}|`)) {
        this.toasted.delete(key);
      }
    }
    this.options.log.info(`Permissions reset for ${grantKey}`);
    this.fire({ matches: (entry) => grantKeyFor(entry) === grantKey, reloadMode: 'silent' });
  }

  /** Tooltip lines for a board; empty when it asks for nothing beyond its own folder. */
  describe(entry: BoardEntry): string[] {
    const grant = this.effective(entry);
    const words = (request: PrivilegedRequest): string => describeRequest(request).join('; ');
    switch (grant.state) {
      case 'granted':
        return [`Granted: ${words(grant.effective)}`];
      case 'ungranted':
        return [`Asks for (not granted): ${words(grant.request)}`];
      case 'denied':
        return ['Denied for this session'];
      case 'restricted':
        return ['Workspace is not trusted: extra permissions are unavailable'];
      default:
        return [];
    }
  }

  listGrants(): ListedGrant[] {
    return this.options.store.list();
  }

  listDenied(): DeniedBoard[] {
    return [...this.denied.entries()].map(([grantKey, { entry }]) => ({ grantKey, entry }));
  }

  dispose(): void {
    this.trustSubscription.dispose();
    this.listeners.clear();
  }

  private clearPicks(grantKey?: string): void {
    for (const [key, picks] of this.sessionPicks) {
      if (grantKey === undefined || key === grantKey) {
        picks.clear();
      }
    }
  }

  private fire(change: PermissionChange): void {
    for (const listener of [...this.listeners]) {
      try {
        void listener(change);
      } catch (error) {
        this.options.log.warn(`Permission change listener failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  private askOnce(entry: BoardEntry, request: PrivilegedRequest): Promise<void> {
    const pendingKey = `${grantKeyFor(entry)}|${requestHash(request)}`;
    const existing = this.pending.get(pendingKey);
    if (existing) {
      return existing;
    }
    const run = this.tail.then(() => this.ask(entry, request));
    this.tail = run.catch(() => undefined);
    const tracked = run.finally(() => {
      this.pending.delete(pendingKey);
    });
    this.pending.set(pendingKey, tracked);
    return tracked;
  }

  private async ask(entry: BoardEntry, request: PrivilegedRequest): Promise<void> {
    const state = this.effective(entry).state;
    if (state !== 'ungranted' && state !== 'denied') {
      return; // answered while this prompt waited its turn
    }
    const grantKey = grantKeyFor(entry);
    let allowed = false;
    try {
      allowed = await this.options.prompt(entry, request);
    } catch (error) {
      this.options.log.warn(`Trust prompt failed for ${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
    }
    if (allowed) {
      await this.options.store.set(entry, request);
      this.denied.delete(grantKey);
      this.options.log.info(`Permissions granted to ${entry.name} (${grantKey})`);
    } else {
      this.denied.set(grantKey, { hash: requestHash(request), entry });
      this.clearPicks(grantKey);
      this.options.log.info(`Permissions denied for ${entry.name} for this session`);
    }
    this.fire({ matches: (candidate) => grantKeyFor(candidate) === grantKey });
  }

  private toastOnce(entry: BoardEntry, request: PrivilegedRequest): void {
    const grantKey = grantKeyFor(entry);
    const toastKey = `${grantKey}|${requestHash(request)}`;
    if (this.toasted.has(toastKey)) {
      return;
    }
    this.toasted.add(toastKey);
    void this.options
      .toast(toastMessage(entry), REVIEW_ACTION)
      .then(async (review) => {
        if (!review) {
          return;
        }
        await this.ensure(entry, 'ask-again');
        if (this.effective(entry).state === 'granted') {
          this.fire({ matches: (candidate) => grantKeyFor(candidate) === grantKey, reloadMode: 'silent' });
        }
      })
      .catch((error: unknown) => {
        this.options.log.warn(`Permission toast failed for ${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
      });
  }
}
