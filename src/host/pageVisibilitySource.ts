// One job: turn a webview panel or view into "is it on screen" plus a change event, for `persephone.page.visible`.
// `visible` is the host's truth (VS Code hides a webview with CSS, so `document.visibilityState` stays "visible").
import * as vscode from 'vscode';

export interface PageVisibilitySource {
  readonly visible: boolean;
  onDidChange(listener: (visible: boolean) => void): vscode.Disposable;
}

interface PanelLike {
  readonly visible: boolean;
  onDidChangeViewState(listener: () => void): vscode.Disposable;
}

interface ViewLike {
  readonly visible: boolean;
  onDidChangeVisibility(listener: () => void): vscode.Disposable;
}

/** `visible` throws after the panel or view is disposed; that reads as hidden. */
function safeVisible(source: { readonly visible: boolean }): boolean {
  try {
    return source.visible;
  } catch {
    return false;
  }
}

/** Notifies only when the value changes (a panel also reports `active` and `viewColumn` changes). */
function watch(
  source: { readonly visible: boolean },
  subscribe: (fire: () => void) => vscode.Disposable,
  listener: (visible: boolean) => void,
): vscode.Disposable {
  let last = safeVisible(source);
  return subscribe(() => {
    const now = safeVisible(source);
    if (now !== last) {
      last = now;
      listener(now);
    }
  });
}

export function fromPanel(panel: PanelLike): PageVisibilitySource {
  return {
    get visible() {
      return safeVisible(panel);
    },
    onDidChange: (listener) => watch(panel, (fire) => panel.onDidChangeViewState(() => fire()), listener),
  };
}

export function fromView(view: ViewLike): PageVisibilitySource {
  return {
    get visible() {
      return safeVisible(view);
    },
    onDidChange: (listener) => watch(view, (fire) => view.onDidChangeVisibility(() => fire()), listener),
  };
}
