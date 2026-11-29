// Fake `BoardsPort` / `PagesPort` for the node tests: plain data, recorded calls, controllable answers.
import type { AssociateOutcome, BoardRecord, BoardReloadOutcome, BoardsPort, CreateOutcome, OpenOutcome } from '../../agent/nodes/boardsNode';
import type { IAiVisible } from '../../agent/aiVisionLoader';
import type { ConsoleEntry, ConsoleQuery, ConsoleRead, PageRecord, PageReloadOutcome, PagesPort } from '../../agent/nodes/pagesNode';
import { TEMPLATES } from '../../agent/boardTemplates';
import type { ShotAnswer, ShotArgs } from '../../debug/pageShotProtocol';

/** A real 1x1 PNG. */
export const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

export function shotAnswer(extra: Partial<ShotAnswer> = {}): ShotAnswer {
  return {
    bytes: new Uint8Array(Buffer.from(TINY_PNG_BASE64, 'base64')),
    mimeType: 'image/png',
    width: 1,
    height: 1,
    scale: 1,
    cssSize: { width: 800, height: 600 },
    devicePixelRatio: 1,
    format: 'png',
    captured: 'viewport',
    region: { x: 0, y: 0, width: 800, height: 600 },
    notes: [],
    ...extra,
  };
}

export function boardRecord(ref: string, extra: Partial<BoardRecord> = {}): BoardRecord {
  return {
    key: `/boards/${ref}`.toLowerCase(),
    id: `local/${ref}`,
    name: ref,
    ref,
    source: 'workspace',
    status: 'ok',
    hasEntryHtml: true,
    folder: `/boards/${ref}`,
    fileMasks: [],
    folderMasks: [],
    editorPriority: 0,
    editorKind: 'simple',
    editorSources: 'local',
    settings: [],
    issues: [],
    permissions: { state: 'none', requested: [], granted: [], requestedFlags: { fileSystem: false, execute: false, network: false, openExternal: false, appScripting: false }, grantedFlags: { fileSystem: false, execute: false, network: false, openExternal: false, appScripting: false } },
    defaultEditorFor: [],
    pageIds: [],
    ...extra,
  };
}

export function pageRecord(id: string, boardRef: string, extra: Partial<PageRecord> = {}): PageRecord {
  return { id, boardKey: `/boards/${boardRef}`.toLowerCase(), board: boardRef, boardId: `local/${boardRef}`, kind: 'tab', visible: true, loaded: true, errorCount: 0, app: false, ...extra };
}

export function consoleEntry(seq: number, extra: Partial<ConsoleEntry> = {}): ConsoleEntry {
  return { seq, time: Date.UTC(2026, 10, 27, 12, 0, seq), kind: 'console', level: 'log', text: `line ${seq}`, repeat: 1, ...extra };
}

export class FakeBoardsPort implements BoardsPort {
  records: BoardRecord[] = [];
  refreshed = 0;
  calls: { method: string; args: unknown[] }[] = [];
  openResult: Promise<OpenOutcome> = Promise.resolve({ as: 'tab', pageId: 'p1', loaded: true });
  reloadResult: BoardReloadOutcome[] = [{ pageId: 'p1', loaded: true }];
  associateResult: AssociateOutcome | Error = { mask: '*.todo', target: 'workspace' };
  dissociateResult: { removed: { mask: string; target: string }[] } = { removed: [] };
  filesResult = { items: [{ path: 'index.html', type: 'file' as const }], total: 1 };
  createResult: CreateOutcome | Error | undefined;

  list = () => this.records;
  refresh = async () => {
    this.refreshed++;
  };
  files = async (...args: [string, string, boolean, number]) => {
    this.calls.push({ method: 'files', args });
    return this.filesResult;
  };
  open = (...args: [string, { as: string; file?: string }]) => {
    this.calls.push({ method: 'open', args });
    return this.openResult;
  };
  reload = async (...args: [string]) => {
    this.calls.push({ method: 'reload', args });
    return this.reloadResult;
  };
  associate = async (...args: [string, string, 'user' | 'workspace' | undefined, boolean]) => {
    this.calls.push({ method: 'associate', args });
    if (this.associateResult instanceof Error) {
      throw this.associateResult;
    }
    return this.associateResult;
  };
  dissociate = async (...args: [string, string | undefined]) => {
    this.calls.push({ method: 'dissociate', args });
    return this.dissociateResult;
  };
  templates = () => Object.values(TEMPLATES);
  create = async (...args: Parameters<BoardsPort['create']>) => {
    this.calls.push({ method: 'create', args });
    if (this.createResult instanceof Error) {
      throw this.createResult;
    }
    return (
      this.createResult ?? {
        id: `local/${args[0]}`,
        name: args[0],
        ref: args[0],
        folder: `/ws/.boards/${args[0]}`,
        source: args[1].location === 'user' ? ('user' as const) : ('workspace' as const),
        registered: true,
        status: 'ok' as const,
        issues: [],
        files: ['board-manifest.json', 'index.html', 'app.js'],
      }
    );
  };
}

export class FakePagesPort implements PagesPort {
  records: PageRecord[] = [];
  closed = new Set<string>();
  entries: ConsoleEntry[] = [];
  queries: ConsoleQuery[] = [];
  calls: { method: string; args: unknown[] }[] = [];
  /** Throw this from the next page command. */
  failure: (Error & { code?: string }) | undefined;
  reloadResult: PageReloadOutcome = { loaded: true };
  frames: Record<string, { build?: string; visible: boolean; loaded: boolean }> = {};

  list = (boardKey?: string) => (boardKey === undefined ? this.records : this.records.filter((record) => record.boardKey === boardKey));
  get = (id: string) => this.records.find((record) => record.id === id);
  wasClosed = (id: string) => this.closed.has(id);
  console = (id: string, query: ConsoleQuery): ConsoleRead => {
    this.queries.push(query);
    this.calls.push({ method: 'console', args: [id, query] });
    const levels = ['debug', 'log', 'info', 'warn', 'error'];
    let list = this.entries.filter((entry) => query.minLevel === undefined || entry.kind === 'bridge' || entry.kind === 'marker' || levels.indexOf(entry.level) >= levels.indexOf(query.minLevel));
    if (query.sinceSeq !== undefined) {
      list = list.filter((entry) => entry.seq >= query.sinceSeq!);
    }
    if (query.kinds) {
      list = list.filter((entry) => query.kinds!.includes(entry.kind));
    }
    if (query.limit !== undefined) {
      list = list.slice(-query.limit);
    }
    return { entries: list, nextSeq: (this.entries.at(-1)?.seq ?? 0) + 1, dropped: 0, suppressed: 0, reloads: 0, loaded: true };
  };
  private command = async <T>(method: string, args: unknown[], value: T): Promise<T> => {
    this.calls.push({ method, args });
    if (this.failure) {
      throw this.failure;
    }
    return value;
  };
  snapshot = (id: string, args: object) => this.command('snapshot', [id, args], { text: '- button "Go" [ref=e1]', refs: 1, truncated: false, title: 'T' });
  click = (id: string, target: string, options?: object) =>
    this.command('click', options === undefined ? [id, target] : [id, target, options], { ok: true as const, target: 'button "Go"', matches: 1 });
  pressKey = (id: string, key: string, options: object) => this.command('pressKey', [id, key, options], { ok: true as const, key, target: 'textbox "Name"', focused: undefined as string | null | undefined });
  select = (id: string, target: string, values: string[]) => this.command('select', [id, target, values], { ok: true as const, target: 'combobox "Color"', selected: values });
  check = (id: string, target: string) => this.command('check', [id, target], { ok: true as const, target: 'checkbox "Agree"', checked: true, changed: true });
  uncheck = (id: string, target: string) => this.command('uncheck', [id, target], { ok: true as const, target: 'checkbox "Agree"', checked: false, changed: true });
  type = (id: string, target: string, text: string, options: object) => this.command('type', [id, target, text, options], { ok: true as const, target: 'textbox "Name"', valueLength: text.length });
  waitFor = (id: string, args: object) => this.command('waitFor', [id, args], { ok: true as const, elapsedMs: 12 });
  eval = (id: string, code: string, options: object) => this.command('eval', [id, code, options], { type: 'number', text: '42', truncated: false });
  shot: ShotAnswer = shotAnswer();
  screenshot = (id: string, args: ShotArgs) => this.command('screenshot', [id, args], this.shot);
  reload = async (id: string) => {
    this.calls.push({ method: 'reload', args: [id] });
    return this.reloadResult;
  };
  frameOf = (id: string) => this.frames[id] ?? { visible: true, loaded: false };
  /** The exposed model per page id (a record needs `app: true` to list it). */
  models: Record<string, IAiVisible> = {};
  app = (id: string) => this.models[id];
}

export function codedError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}
