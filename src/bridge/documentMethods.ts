// `document.*` bridge methods over a port. No `vscode` import: the port hides the TextDocument.
import type { BridgeMethod } from './bridgeMethods';
import { assertDocumentText } from './documentText';
import { BridgeFailure, type BoardDocumentInfo } from './protocol';

/** What the methods need from a document; `BoardDocumentSync` implements it. */
export interface BoardDocumentPort {
  info(): Promise<BoardDocumentInfo>;
  getText(): Promise<string>;
  setText(text: string): Promise<{ changed: boolean; version: number }>;
  save(): Promise<boolean>;
}

export function createDocumentMethods(port: BoardDocumentPort): BridgeMethod[] {
  return [
    { name: 'document.info', handler: () => port.info() },
    { name: 'document.getText', handler: async () => ({ text: await port.getText() }) },
    {
      name: 'document.setText',
      handler: ({ params }) => {
        if (!params || typeof params !== 'object' || Array.isArray(params)) {
          throw new BridgeFailure('invalid-params', 'params must be an object');
        }
        return port.setText(assertDocumentText((params as Record<string, unknown>).text));
      },
    },
    { name: 'document.save', handler: async () => ({ saved: await port.save() }) },
  ];
}
