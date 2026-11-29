// One job: the `editors` node: the state of the text editors and documents, reading a workspace file or an
// open document, opening files (split, selection, custom editor), diff, select and save. Logic over
// `EditorsPort`; the `vscode` implementation is `vscode/editorsPort.ts`. No text edits and no file
// create/rename/delete here.
import { optionalBoolean, optionalEnum, optionalInteger, optionalOptions, optionalString, requireOptions, requireString } from '../argChecks';
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import { decodeText } from '../../fs/textCodec';
import type { Range4 } from '../rangeArg';
import { parseRange, parseRanges } from '../rangeArg';
import { suggestSimilar } from '../textSearch';
import type { TabRecord } from './tabsNode';
import { pendingNote, raceTimeout, UI_TIMEOUT_MS } from '../withTimeout';

export const MAX_DOCUMENTS = 50;
export const MAX_SELECTIONS = 20;
export const MAX_VISIBLE_RANGES = 5;
export const SELECTED_TEXT_CHARS = 500;
export const MAX_READ_CHARS = 20_000;
export const MAX_READ_BYTES = 2 * 1024 * 1024;
export const MAX_UNTITLED_CHARS = 200_000;

export const REVEAL_MODES = ['default', 'center', 'centerIfOutside', 'top', 'none'] as const;
export type RevealMode = (typeof REVEAL_MODES)[number];

export interface EditorState {
  path?: string;
  uri: string;
  scheme: string;
  language: string;
  dirty: boolean;
  untitled: boolean;
  lineCount: number;
  viewColumn?: number;
  active?: boolean;
  selections: Range4[];
  /** Full text of the primary selection (the node cuts it). */
  selectedText: string;
  visibleRanges: Range4[];
  eol: 'lf' | 'crlf';
  encoding: string;
}

export interface DocumentState {
  path?: string;
  uri: string;
  scheme: string;
  language: string;
  dirty: boolean;
  untitled: boolean;
  lineCount: number;
  visible: boolean;
}

export type ReadSource =
  | { kind: 'open'; path?: string; uri: string; language: string; dirty: boolean; lineCount: number; text: string }
  | { kind: 'disk'; path?: string; uri: string; size: number; bytes?: Uint8Array };

export interface OpenOptions {
  column?: 'active' | 'beside' | number;
  preview?: boolean;
  preserveFocus?: boolean;
  selection?: Range4;
  editor: 'default' | 'text' | string;
}

export interface OpenOutcome {
  uri: string;
  path?: string;
  /** The tab that shows the target, when VS Code reports it after the command. */
  tab?: TabRecord;
  groups: number;
}

export type SaveOutcome =
  | { kind: 'saved' | 'alreadySaved'; path?: string; uri: string }
  | { kind: 'untitled' | 'notOpen' | 'failed'; path?: string; uri: string };

export interface EditorsPort {
  active(): EditorState | undefined;
  visible(): EditorState[];
  documents(): DocumentState[];
  /** `undefined` target = the active text editor's document. Rejects with a readable Error. */
  read(target: string | undefined, maxBytes: number): Promise<ReadSource>;
  open(target: string, options: OpenOptions): Promise<OpenOutcome>;
  diff(left: string, right: string, title: string | undefined): Promise<OpenOutcome>;
  languages(): Promise<string[]>;
  openUntitled(content: string | undefined, language: string | undefined): Promise<EditorState>;
  select(ranges: Range4[], options: { reveal: RevealMode; target?: string }): Promise<{ editor: EditorState; clamped: boolean }>;
  save(target: string | undefined): Promise<SaveOutcome>;
}

export interface EditorsNodeDeps {
  port: EditorsPort;
  timeoutMs?: number;
}

const HELP = [
  'Text editors and documents of this window. Lines and characters are 0-based everywhere (inputs and results); the editor UI shows line + 1.',
  '- editors.active: the focused text editor { path?, uri, scheme, language, dirty, untitled, lineCount, viewColumn?, selections, selectedText?, visibleRanges, eol, encoding }, or null when no text editor has focus (a board or webview has it: look at tabs.groups). Ranges are [startLine, startCharacter, endLine, endCharacter].',
  '- editors.visible: the visible text editors. Custom editors (boards) and webviews are tabs, not text editors: see tabs.list().',
  '- editors.documents: text documents known to the window, files first (50 max): { path?, uri, scheme, language, dirty, untitled, lineCount, visible }. Includes documents without a tab (output:, git:).',
  '- editors.read(target?, { fromLine?, toLine?, maxChars? }): read-only. Text of the active document (no target), an already-open document (unsaved text wins; address it by the uri from editors.documents) or a file in a workspace folder (from disk, at most 2 MiB, UTF-8 text). toLine is inclusive; at most 20000 characters per call, continue from nextFromLine. Anything else is refused: open it first with editors.open(path) and then read the open document.',
  '- editors.open(target, { column?: "active" | "beside" | 1..9, preview?, preserveFocus?, selection?: range, editor?: "default" | "text" | viewType }): open any file (workspace path, absolute path or uri string). Default editor follows the user\'s editor associations (a file bound to a board opens as the board); "text" forces the text editor; a view type such as "persephoneBoards.editor" (text document, content-host boards) or "persephoneBoards.binaryEditor" (read-only, simple boards, binary files) opens that custom editor. column "beside" splits to the side.',
  '- editors.openUntitled(content?, language?): a new unsaved document (language ids from commands or the editor, e.g. "markdown"; up to 200000 characters).',
  '- editors.diff(left, right, title?): open the diff editor for two files.',
  '- editors.select(range | range[], { reveal?: "default" | "center" | "centerIfOutside" | "top" | "none", target? }): set the selection of the active text editor (or the visible editor showing target) and scroll to it; reveal defaults to "center".',
  '- editors.save(target?): save an open dirty document to disk (an untitled document needs the Save As dialog: commands.execute("workbench.action.files.saveAs")).',
  'Closing is in tabs (tabs.close). File edits are not offered here: use the agent\'s own edit tools, or commands.execute for editor commands.',
].join('\n');

const OPEN_EXAMPLE = 'editors.open("src/extension.ts", { column: "beside", selection: [0, 0, 0, 5] })';

export interface EditorsNode extends IAiVisible {
  readonly active: Record<string, unknown> | null;
  readonly visible: Record<string, unknown>[];
  readonly documents: Record<string, unknown>;
  read(target?: unknown, options?: unknown): Promise<Record<string, unknown>>;
  open(target?: unknown, options?: unknown): Promise<Record<string, unknown>>;
  openUntitled(content?: unknown, language?: unknown): Promise<Record<string, unknown>>;
  diff(left?: unknown, right?: unknown, title?: unknown): Promise<Record<string, unknown>>;
  select(range?: unknown, options?: unknown): Promise<Record<string, unknown>>;
  save(target?: unknown): Promise<Record<string, unknown>>;
}

function cutSelection(text: string): { selectedText?: string; selectedTextTruncated?: boolean } {
  if (text === '') {
    return {};
  }
  return text.length > SELECTED_TEXT_CHARS ? { selectedText: text.slice(0, SELECTED_TEXT_CHARS), selectedTextTruncated: true } : { selectedText: text };
}

export function editorOutput(state: EditorState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (state.path !== undefined) {
    out.path = state.path;
  }
  out.uri = state.uri;
  out.scheme = state.scheme;
  out.language = state.language;
  out.dirty = state.dirty;
  out.untitled = state.untitled;
  out.lineCount = state.lineCount;
  if (state.viewColumn !== undefined) {
    out.viewColumn = state.viewColumn;
  }
  if (state.active !== undefined) {
    out.active = state.active;
  }
  out.selections = state.selections.slice(0, MAX_SELECTIONS);
  if (state.selections.length > MAX_SELECTIONS) {
    out.selectionsTotal = state.selections.length;
    out.note = `Showing ${MAX_SELECTIONS} of ${state.selections.length} selections.`;
  }
  Object.assign(out, cutSelection(state.selectedText));
  out.visibleRanges = state.visibleRanges.slice(0, MAX_VISIBLE_RANGES);
  out.eol = state.eol;
  out.encoding = state.encoding;
  return out;
}

function documentOutput(state: DocumentState): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (state.path !== undefined) {
    out.path = state.path;
  }
  return { ...out, uri: state.uri, scheme: state.scheme, language: state.language, dirty: state.dirty, untitled: state.untitled, lineCount: state.lineCount, visible: state.visible };
}

function column(value: unknown): 'active' | 'beside' | number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'number') {
    return optionalInteger(value, 'column', OPEN_EXAMPLE, { min: 1, max: 9 });
  }
  return optionalEnum(value, 'column', ['active', 'beside'] as const, OPEN_EXAMPLE);
}

function openResult(outcome: OpenOutcome): Record<string, unknown> {
  const out: Record<string, unknown> = { opened: true };
  if (outcome.path !== undefined) {
    out.path = outcome.path;
  }
  out.uri = outcome.uri;
  if (outcome.tab) {
    out.group = outcome.tab.group;
    const { tab } = outcome;
    out.tab = { label: tab.label, kind: tab.kind, ...(tab.board ? { board: true } : {}), ...(tab.viewType ? { viewType: tab.viewType } : {}), dirty: tab.dirty, preview: tab.preview };
  } else {
    out.confirmed = false;
    out.note = 'The command returned but the active tab is another resource (it may still be loading). Check tabs.list().';
  }
  out.groups = outcome.groups;
  return out;
}

export function createEditorsNode(deps: EditorsNodeDeps): EditorsNode {
  const { port } = deps;
  const timeoutMs = deps.timeoutMs ?? UI_TIMEOUT_MS;

  const members: AgentMember[] = [
    { name: 'active', kind: 'property', summary: 'The focused text editor (file, language, dirty, selections, selected text, visible range), or null.' },
    { name: 'visible', kind: 'property', summary: 'The visible text editors.' },
    { name: 'documents', kind: 'property', summary: 'Text documents known to the window (50 max, files first).' },
    {
      name: 'read',
      kind: 'method',
      readOnly: true,
      signature: 'read(target?: string, options?: { fromLine?, toLine?, maxChars? })',
      summary: 'Text of the active or an open document, or of a workspace file (0-based, toLine inclusive, 20000 characters per call).',
    },
    {
      name: 'open',
      kind: 'method',
      signature: 'open(target: string, options?: { column?, preview?, preserveFocus?, selection?, editor? })',
      summary: 'Open a file in an editor: split beside, set a selection, or use a custom editor (a board).',
    },
    { name: 'openUntitled', kind: 'method', signature: 'openUntitled(content?: string, language?: string)', summary: 'A new unsaved document.' },
    { name: 'diff', kind: 'method', signature: 'diff(left: string, right: string, title?: string)', summary: 'Open the diff editor for two files.' },
    {
      name: 'select',
      kind: 'method',
      signature: 'select(range | range[], options?: { reveal?, target? })',
      summary: 'Set the selection of a text editor and scroll to it (0-based [startLine, startCharacter, endLine, endCharacter]).',
    },
    {
      name: 'save',
      kind: 'method',
      signature: 'save(target?: string)',
      summary: 'Save a dirty open document to disk.',
      caution: 'Writes the file to disk.',
    },
  ];

  async function awaited<T>(work: Promise<T>) {
    return raceTimeout(work, timeoutMs);
  }

  return {
    aiVision: {
      kind: 'Editors',
      summary: 'Text editors and documents: state, read, open, split, select.',
      members,
      help: HELP,
      summarize: () => ({ active: port.active()?.path ?? port.active()?.uri ?? null, visible: port.visible().length, documents: port.documents().length }),
    },

    get active() {
      const state = port.active();
      return state ? editorOutput(state) : null;
    },

    get visible() {
      return port.visible().map(editorOutput);
    },

    get documents() {
      const all = port.documents();
      const ordered = [...all.filter((doc) => doc.scheme === 'file' || doc.scheme === 'untitled'), ...all.filter((doc) => doc.scheme !== 'file' && doc.scheme !== 'untitled')];
      const items = ordered.slice(0, MAX_DOCUMENTS).map(documentOutput);
      const out: Record<string, unknown> = { total: all.length, shown: items.length, items };
      if (all.length > items.length) {
        out.note = `Showing ${items.length} of ${all.length} documents (files first).`;
      }
      return out;
    },

    async read(target?: unknown, options?: unknown) {
      const example = 'editors.read("src/extension.ts", { fromLine: 0, toLine: 80 })';
      const wanted = optionalString(target, 'target', example);
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['fromLine', 'toLine', 'maxChars'], example);
      const fromLine = optionalInteger(bag.fromLine, 'fromLine', example, { min: 0 }) ?? 0;
      const toLineArg = optionalInteger(bag.toLine, 'toLine', example, { min: 0 });
      const maxChars = Math.min(optionalInteger(bag.maxChars, 'maxChars', example, { min: 1 }) ?? MAX_READ_CHARS, MAX_READ_CHARS);
      if (toLineArg !== undefined && fromLine > toLineArg) {
        throw new Error(`"fromLine" (${fromLine}) is after "toLine" (${toLineArg}). Example: ${example}`);
      }
      const source = await port.read(wanted, MAX_READ_BYTES);
      let text: string;
      if (source.kind === 'open') {
        text = source.text;
      } else if (source.bytes === undefined) {
        throw new Error(`The file is ${source.size} bytes; editors.read reads files up to ${MAX_READ_BYTES} bytes. Open it (editors.open) and read the open document, or search it with another tool.`);
      } else {
        try {
          text = decodeText(source.bytes).text;
        } catch (error) {
          throw new Error(`"${source.path ?? source.uri}" is not readable text: ${error instanceof Error ? error.message : String(error)}.`, { cause: error });
        }
      }
      const lines = text.split(/\r?\n/);
      const lineCount = lines.length;
      if (fromLine >= lineCount) {
        throw new Error(`"fromLine" ${fromLine} is beyond the last line (${lineCount - 1}). The document has ${lineCount} lines (0-based).`);
      }
      const last = Math.min(toLineArg ?? lineCount - 1, lineCount - 1);
      const taken: string[] = [];
      let chars = 0;
      let truncated = false;
      let toLine = fromLine;
      let nextFromLine: number | undefined;
      for (let line = fromLine; line <= last; line++) {
        const cost = lines[line].length + (taken.length > 0 ? 1 : 0);
        if (chars + cost > maxChars) {
          truncated = true;
          if (taken.length === 0) {
            taken.push(lines[line].slice(0, maxChars));
            toLine = line;
            nextFromLine = line < lineCount - 1 ? line + 1 : undefined;
          } else {
            nextFromLine = line;
          }
          break;
        }
        taken.push(lines[line]);
        chars += cost;
        toLine = line;
      }
      const out: Record<string, unknown> = {};
      if (source.path !== undefined) {
        out.path = source.path;
      }
      out.uri = source.uri;
      out.source = source.kind === 'open' ? 'open document' : 'disk';
      if (source.kind === 'open') {
        out.language = source.language;
        out.dirty = source.dirty;
      }
      Object.assign(out, { lineCount, fromLine, toLine, truncated });
      if (nextFromLine !== undefined) {
        out.nextFromLine = nextFromLine;
      }
      out.text = taken.join('\n');
      return out;
    },

    async open(target?: unknown, options?: unknown) {
      const path = requireString(target, 'target', OPEN_EXAMPLE);
      const bag = optionalOptions(options, 'options', OPEN_EXAMPLE);
      requireOptions(bag, ['column', 'preview', 'preserveFocus', 'selection', 'editor'], OPEN_EXAMPLE);
      const request: OpenOptions = { editor: optionalString(bag.editor, 'editor', OPEN_EXAMPLE) ?? 'default' };
      const where = column(bag.column);
      if (where !== undefined) {
        request.column = where;
      }
      const preview = optionalBoolean(bag.preview, 'preview', OPEN_EXAMPLE);
      if (preview !== undefined) {
        request.preview = preview;
      }
      const preserveFocus = optionalBoolean(bag.preserveFocus, 'preserveFocus', OPEN_EXAMPLE);
      if (preserveFocus !== undefined) {
        request.preserveFocus = preserveFocus;
      }
      if (bag.selection !== undefined && bag.selection !== null) {
        request.selection = parseRange(bag.selection, 'selection');
      }
      const outcome = await awaited(port.open(path, request));
      if (!outcome.done) {
        return { pending: true, note: pendingNote(timeoutMs) };
      }
      return openResult(outcome.value);
    },

    async openUntitled(content?: unknown, language?: unknown) {
      const example = 'editors.openUntitled("hello", "markdown")';
      if (content !== undefined && content !== null && typeof content !== 'string') {
        throw new Error(`"content" must be a string, got ${typeof content}. Example: ${example}`);
      }
      if (typeof content === 'string' && content.length > MAX_UNTITLED_CHARS) {
        throw new Error(`"content" is ${content.length} characters; at most ${MAX_UNTITLED_CHARS}. Write larger text to a file and open it.`);
      }
      const id = optionalString(language, 'language', example);
      if (id !== undefined) {
        const known = await port.languages();
        if (!known.includes(id)) {
          const near = suggestSimilar(known, id);
          throw new Error(`Unknown language "${id}".${near.length > 0 ? ` Did you mean ${near.map((item) => `"${item}"`).join(', ')}?` : ''} Example: ${example}`);
        }
      }
      const state = await port.openUntitled(typeof content === 'string' ? content : undefined, id);
      return editorOutput(state);
    },

    async diff(left?: unknown, right?: unknown, title?: unknown) {
      const example = 'editors.diff("a.txt", "b.txt")';
      const a = requireString(left, 'left', example);
      const b = requireString(right, 'right', example);
      const label = optionalString(title, 'title', example);
      const outcome = await awaited(port.diff(a, b, label));
      if (!outcome.done) {
        return { pending: true, note: pendingNote(timeoutMs) };
      }
      return openResult(outcome.value);
    },

    async select(range?: unknown, options?: unknown) {
      const example = 'editors.select([0, 0, 0, 10])';
      const ranges = parseRanges(range, 'range');
      const bag = optionalOptions(options, 'options', example);
      requireOptions(bag, ['reveal', 'target'], example);
      const reveal = optionalEnum(bag.reveal, 'reveal', REVEAL_MODES, 'editors.select([0, 0, 0, 10], { reveal: "top" })') ?? 'center';
      const target = optionalString(bag.target, 'target', 'editors.select([0, 0, 0, 10], { target: "src/extension.ts" })');
      const result = await port.select(ranges, target === undefined ? { reveal } : { reveal, target });
      const out: Record<string, unknown> = { selected: result.editor.selections.length, editor: editorOutput(result.editor) };
      if (result.clamped) {
        out.clamped = true;
        out.note = 'A range reached beyond the document and was clamped to it.';
      }
      return out;
    },

    async save(target?: unknown) {
      const example = 'editors.save("src/extension.ts")';
      const wanted = optionalString(target, 'target', example);
      const outcome = await port.save(wanted);
      const where = outcome.path ?? outcome.uri;
      switch (outcome.kind) {
        case 'notOpen':
          throw new Error(`"${wanted ?? where}" is not an open document. editors.save works on open documents (editors.documents lists them).`);
        case 'untitled':
          throw new Error('An untitled document has no file yet and needs the Save As dialog: commands.execute("workbench.action.files.saveAs").');
        case 'failed':
          throw new Error(`VS Code could not save "${where}" (read-only, locked, or a write error).`);
        default: {
          const out: Record<string, unknown> = { saved: true };
          if (outcome.kind === 'alreadySaved') {
            out.alreadySaved = true;
          }
          if (outcome.path !== undefined) {
            out.path = outcome.path;
          }
          out.uri = outcome.uri;
          return out;
        }
      }
    },
  };
}
