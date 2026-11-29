// The dependencies every `window.persephone` fragment receives, and the fragment shape. DOM-free: the DOM-bound
// parts (theme probe, webview state) arrive as ports. Adding a member group later = one new `<name>-api.ts` and one
// entry in `FRAGMENTS` (`composePersephone.ts`); each top-level key has exactly one owning fragment.
import type { PersephoneBoot } from '../../bridge/persephoneBoot';
import type { BridgeClient } from '../bridgeClient';
import type { ChromeSnapshot } from './chrome/chromeState';
import type { FetchDom } from './fetchWire';

/** The concrete colours of one theme revision. */
export interface ThemeSnapshot {
  /** `body.dataset.vscodeThemeId`, `""` until `<body>` exists. Opaque. */
  id: string;
  isDark: boolean;
  /** `--p-*` name to concrete colour string (`#rrggbb` or `rgba(r, g, b, a)`), all 37. */
  vars: Record<string, string>;
}

/** Resolves the theme through the DOM; faked in unit tests. */
export interface ThemeResolver {
  /** Resolves the current theme now (never cached: callers decide when a revision changed). */
  resolve(): ThemeSnapshot;
  /** `onMaybeChanged` fires (coalesced) when the theme may have changed; returns the unsubscribe function. */
  subscribe(onMaybeChanged: () => void): () => void;
  /** Writes the concrete `--p-*` values as inline style on `<html>` (contract 5.4). */
  apply(vars: Record<string, string>): void;
}

/** Page-scoped string storage over the webview state. */
export interface PageStatePort {
  read(key: string): unknown;
  write(key: string, value: string): void;
  remove(key: string): void;
}

/** The `persephone.init` reply, validated. */
export interface HandshakeInfo {
  filePath?: string;
  contentHost: boolean;
  visible: boolean;
  busy: boolean;
}

/** What the user did in the board's toolbar or footer; the fragment validates it before a board callback sees it. */
export interface ChromeActionSinks {
  toolbar(action: { id: unknown; type: unknown; value?: unknown }): void;
  statusBar(action: { id: unknown }): void;
}

/** The DOM end of toolbar, statusBar and setStatusText: touches no DOM until the first snapshot that needs a bar. */
export interface ChromePort {
  /** Shows, updates or removes the bars to match the snapshot (called synchronously after every catalog change). */
  render(snapshot: ChromeSnapshot): void;
  /** Where the bars report user actions (set once, at install). */
  setActions(sinks: ChromeActionSinks): void;
}

export interface PersephoneDeps {
  client: BridgeClient;
  boot: PersephoneBoot;
  state: PageStatePort;
  theme: ThemeResolver;
  /** Resolves with the one `persephone.init` reply; rejects with the plain host-unavailable error. */
  whenHandshake(): Promise<HandshakeInfo>;
  /** The browser objects `persephone.fetch` needs (`Response`, `DOMException`, `Blob`); real in the page, fake in tests. */
  fetchDom: FetchDom;
  /** The board toolbar and footer (US-059); real in the page, fake in tests. */
  chrome: ChromePort;
  log: Pick<Console, 'error' | 'warn'>;
  /** The board-model channel and the ai-vision library (injected: the library is ESM-only, see `ai-vision-api.ts`). */
  aiVision: { lib: AiVisionPageLib; channel: AppChannel };
}

/** One file per fragment; returns the members it owns (extras beside `api` are allowed). */
export type PersephoneFragment = (deps: PersephoneDeps) => { api: object };

/** The page end of the `board-debug` channel for a board's exposed model (`persephone.aiVision`, US-043). */
export interface AppChannel {
  /** Posts a registration or a note to the host; never throws. */
  emit(event: 'register' | 'notify', data: unknown): void;
  /** Answers one host command (`aiVision.request`); throws if the name is taken. */
  handle(command: string, handler: (args: unknown) => unknown | Promise<unknown>): void;
}

/** One remote of `ai-vision/remote` (structural: the real library is injected, see `AiVisionPageLib`). */
export interface AiVisionRemoteLike {
  readonly schemaVersion: number;
  readonly version: number;
  describe(): AiVisionShapeLike;
  handle(request: AiVisionRequestLike): Promise<AiVisionResponseLike>;
  refresh(): void;
  notify(text: string): void;
  dispose(): void;
}

export interface AiVisionNodeShapeLike {
  readonly elements?: readonly { readonly name: string }[];
  readonly members: readonly { readonly node?: AiVisionNodeShapeLike; readonly item?: AiVisionNodeShapeLike }[];
  readonly item?: AiVisionNodeShapeLike;
}

export interface AiVisionShapeLike {
  readonly schemaVersion: number;
  readonly root: AiVisionNodeShapeLike;
}

export interface AiVisionRequestLike {
  readonly action: string;
  readonly path: string;
}

export type AiVisionResponseLike = { readonly ok: boolean; readonly [key: string]: unknown };

export interface AiVisionElementDeclarationLike {
  readonly name: string;
  readonly view?: string;
}

/** What the page shim needs from `ai-vision/remote` and `ai-vision/dom`; imported for real only in `installPersephone.ts`. */
export interface AiVisionPageLib {
  readonly AI_VISION_SCHEMA_VERSION: number;
  expose(
    root: object,
    options: { publish: false; onWarning: (message: string) => void; onHostSignal: (signal: { type: string; text?: string }) => void },
  ): AiVisionRemoteLike;
  createElements(declarations: readonly AiVisionElementDeclarationLike[], highlightElement: unknown): { readonly members: readonly unknown[]; provide(name: string): { value: unknown } | undefined };
  readonly highlightElement: unknown;
}
