// One job: `EditorsPort` over `window` text editors, `workspace.textDocuments`, `workspace.fs` and the
// open/diff commands. Reads never open a document: an unopened file is read from disk.
import * as vscode from 'vscode';
import type { DocumentState, EditorState, EditorsPort, OpenOptions, OpenOutcome, RevealMode, SaveOutcome } from '../nodes/editorsNode';
import { SELECTED_TEXT_CHARS } from '../nodes/editorsNode';
import type { Range4 } from '../rangeArg';
import { findOpenDocument, resolveForOpen, resolveForRead, workspacePathOf } from './targetResolver';
import { findShownTab, readGroupRecords, settle } from './tabsPort';

const REVEAL: Record<Exclude<RevealMode, 'none'>, vscode.TextEditorRevealType> = {
  default: vscode.TextEditorRevealType.Default,
  center: vscode.TextEditorRevealType.InCenter,
  centerIfOutside: vscode.TextEditorRevealType.InCenterIfOutsideViewport,
  top: vscode.TextEditorRevealType.AtTop,
};

function rangeOf(range: vscode.Range): Range4 {
  return [range.start.line, range.start.character, range.end.line, range.end.character];
}

function editorState(editor: vscode.TextEditor, active: vscode.TextEditor | undefined): EditorState {
  const { document } = editor;
  const path = workspacePathOf(document.uri);
  const state: EditorState = {
    uri: document.uri.toString(),
    scheme: document.uri.scheme,
    language: document.languageId,
    dirty: document.isDirty,
    untitled: document.isUntitled,
    lineCount: document.lineCount,
    selections: editor.selections.map(rangeOf),
    selectedText: document.getText(editor.selection).slice(0, SELECTED_TEXT_CHARS + 1),
    visibleRanges: editor.visibleRanges.map(rangeOf),
    eol: document.eol === vscode.EndOfLine.CRLF ? 'crlf' : 'lf',
    encoding: document.encoding,
  };
  if (path !== undefined) {
    state.path = path;
  }
  if (editor.viewColumn !== undefined) {
    state.viewColumn = editor.viewColumn;
  }
  if (active !== undefined) {
    state.active = editor === active;
  }
  return state;
}

function viewColumnOf(column: OpenOptions['column']): vscode.ViewColumn | undefined {
  if (column === 'beside') {
    return vscode.ViewColumn.Beside;
  }
  return typeof column === 'number' ? (column as vscode.ViewColumn) : undefined;
}

function showOptions(options: OpenOptions): vscode.TextDocumentShowOptions {
  const out: vscode.TextDocumentShowOptions = {};
  const viewColumn = viewColumnOf(options.column);
  if (viewColumn !== undefined) {
    out.viewColumn = viewColumn;
  }
  if (options.preview !== undefined) {
    out.preview = options.preview;
  }
  if (options.preserveFocus !== undefined) {
    out.preserveFocus = options.preserveFocus;
  }
  if (options.selection) {
    out.selection = new vscode.Range(...options.selection);
  }
  return out;
}

async function outcomeOf(uri: vscode.Uri, shown: readonly vscode.Uri[]): Promise<OpenOutcome> {
  const wanted = shown.map((candidate) => candidate.toString());
  await settle(() => findShownTab(wanted) !== undefined);
  const tab = findShownTab(wanted);
  const outcome: OpenOutcome = { uri: uri.toString(), groups: readGroupRecords().length };
  const path = workspacePathOf(uri);
  if (path !== undefined) {
    outcome.path = path;
  }
  if (tab) {
    outcome.tab = tab;
  }
  return outcome;
}

async function assertExists(uri: vscode.Uri, input: string): Promise<void> {
  if (uri.scheme !== 'file') {
    return;
  }
  try {
    await vscode.workspace.fs.stat(uri);
  } catch {
    throw new Error(`Cannot open "${input}": not found (${uri.fsPath}).`);
  }
}

export function createVsCodeEditorsPort(): EditorsPort {
  return {
    active: () => {
      const active = vscode.window.activeTextEditor;
      return active ? editorState(active, active) : undefined;
    },

    visible: () => {
      const active = vscode.window.activeTextEditor;
      return vscode.window.visibleTextEditors.map((editor) => editorState(editor, active));
    },

    documents: () => {
      const visible = new Set(vscode.window.visibleTextEditors.map((editor) => editor.document.uri.toString()));
      return vscode.workspace.textDocuments.map((document): DocumentState => {
        const state: DocumentState = {
          uri: document.uri.toString(),
          scheme: document.uri.scheme,
          language: document.languageId,
          dirty: document.isDirty,
          untitled: document.isUntitled,
          lineCount: document.lineCount,
          visible: visible.has(document.uri.toString()),
        };
        const path = workspacePathOf(document.uri);
        if (path !== undefined) {
          state.path = path;
        }
        return state;
      });
    },

    read: async (target, maxBytes) => {
      let document: vscode.TextDocument | undefined;
      let resolved: Awaited<ReturnType<typeof resolveForRead>> | undefined;
      if (target === undefined) {
        document = vscode.window.activeTextEditor?.document;
        if (!document) {
          throw new Error('There is no active text editor. Pass a target, e.g. editors.read("src/extension.ts"), or open a file first (editors.open).');
        }
      } else {
        resolved = await resolveForRead(target);
        document = resolved.document;
      }
      if (document) {
        const path = workspacePathOf(document.uri);
        return {
          kind: 'open' as const,
          ...(path !== undefined ? { path } : {}),
          uri: document.uri.toString(),
          language: document.languageId,
          dirty: document.isDirty,
          lineCount: document.lineCount,
          text: document.getText(),
        };
      }
      const { uri, path } = resolved!;
      const ioUri = resolved!.fsPath !== undefined ? vscode.Uri.file(resolved!.fsPath) : uri;
      let stat: vscode.FileStat;
      try {
        stat = await vscode.workspace.fs.stat(ioUri);
      } catch {
        throw new Error(`Cannot read "${target}": file not found.`);
      }
      if (stat.type & vscode.FileType.Directory) {
        throw new Error(`"${target}" is a folder. Use workspace.find("${target}/**") to list files.`);
      }
      const base = { ...(path !== undefined ? { path } : {}), uri: uri.toString(), size: stat.size };
      if (stat.size > maxBytes) {
        return { kind: 'disk' as const, ...base };
      }
      return { kind: 'disk' as const, ...base, bytes: await vscode.workspace.fs.readFile(ioUri) };
    },

    open: async (target, options) => {
      const resolved = await resolveForOpen(target);
      await assertExists(resolved.uri, target);
      const show = showOptions(options);
      if (options.editor === 'text') {
        await vscode.window.showTextDocument(resolved.uri, show);
      } else if (options.editor === 'default') {
        await vscode.commands.executeCommand('vscode.open', resolved.uri, show);
      } else {
        await vscode.commands.executeCommand('vscode.openWith', resolved.uri, options.editor, show);
      }
      return outcomeOf(resolved.uri, [resolved.uri]);
    },

    diff: async (left, right, title) => {
      const [a, b] = [await resolveForOpen(left), await resolveForOpen(right)];
      await assertExists(a.uri, left);
      await assertExists(b.uri, right);
      const args: unknown[] = [a.uri, b.uri];
      if (title !== undefined) {
        args.push(title);
      }
      await vscode.commands.executeCommand('vscode.diff', ...args);
      return outcomeOf(b.uri, [b.uri]);
    },

    languages: async () => vscode.languages.getLanguages(),

    openUntitled: async (content, language) => {
      const options: { content?: string; language?: string } = {};
      if (content !== undefined) {
        options.content = content;
      }
      if (language !== undefined) {
        options.language = language;
      }
      const document = await vscode.workspace.openTextDocument(options);
      const editor = await vscode.window.showTextDocument(document);
      return editorState(editor, editor);
    },

    select: async (ranges, options) => {
      let editor: vscode.TextEditor | undefined;
      if (options.target !== undefined) {
        const document = findOpenDocument(options.target);
        editor = vscode.window.visibleTextEditors.find((candidate) => candidate.document === document);
        if (!editor) {
          throw new Error(`No visible text editor shows "${options.target}". Open it first: editors.open("${options.target}").`);
        }
      } else {
        editor = vscode.window.activeTextEditor;
        if (!editor) {
          throw new Error('There is no active text editor to select in. Open a file first: editors.open("path").');
        }
      }
      const { document } = editor;
      let clamped = false;
      const valid = ranges.map((range) => {
        const wanted = new vscode.Range(...range);
        const checked = document.validateRange(wanted);
        clamped ||= !checked.isEqual(wanted);
        return checked;
      });
      editor.selections = valid.map((range) => new vscode.Selection(range.start, range.end));
      if (options.reveal !== 'none') {
        editor.revealRange(valid[0], REVEAL[options.reveal]);
      }
      return { editor: editorState(editor, vscode.window.activeTextEditor), clamped };
    },

    save: async (target): Promise<SaveOutcome> => {
      const document = target === undefined ? vscode.window.activeTextEditor?.document : findOpenDocument(target);
      if (!document) {
        if (target === undefined) {
          throw new Error('There is no active text editor. Pass a target: editors.save("src/extension.ts").');
        }
        return { kind: 'notOpen', uri: target };
      }
      const identity = { ...(workspacePathOf(document.uri) !== undefined ? { path: workspacePathOf(document.uri) } : {}), uri: document.uri.toString() };
      if (document.isUntitled) {
        return { kind: 'untitled', ...identity };
      }
      if (!document.isDirty) {
        return { kind: 'alreadySaved', ...identity };
      }
      return { kind: (await document.save()) ? 'saved' : 'failed', ...identity };
    },
  };
}
