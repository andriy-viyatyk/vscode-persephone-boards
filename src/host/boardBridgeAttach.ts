import * as vscode from 'vscode';
import type { BoardEntry } from '../board/boardEntry';
import { BoardBridge, type BridgeLog } from '../bridge/boardBridge';
import { BoardDocumentSync } from '../bridge/boardDocumentSync';
import { featuresForHost } from '../bridge/bootContext';
import { BRIDGE_METHODS, type BridgeServices } from '../bridge/bridgeMethods';
import { createDocumentMethods } from '../bridge/documentMethods';
import type { BoardHostContext } from './boardPanelHooks';

export interface AttachOptions {
  /** Test seam for the document event debounce. */
  documentDebounceMs?: number;
}

/** Builds the panel's bridge; editor panels also get the `document` methods and their sync. */
export function attachBoardBridge(
  panel: Pick<vscode.WebviewPanel, 'webview'>,
  entry: BoardEntry,
  host: BoardHostContext,
  services: BridgeServices,
  log: BridgeLog,
  options: AttachOptions = {},
): vscode.Disposable {
  const panelServices: BridgeServices = { ...services, features: featuresForHost(host.kind) };
  if (host.kind === 'tab') {
    return new BoardBridge(panel.webview, entry, BRIDGE_METHODS, panelServices, log);
  }
  const sync = new BoardDocumentSync(host.document, (event, data) => bridge.post(event, data), {
    debounceMs: options.documentDebounceMs,
    log,
  });
  const bridge = new BoardBridge(
    panel.webview,
    entry,
    [...BRIDGE_METHODS, ...createDocumentMethods(sync)],
    panelServices,
    log,
  );
  return vscode.Disposable.from(bridge, sync);
}
