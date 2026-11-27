// One job: `ExtensionsPort` over `vscode.extensions`, snapshotting extensions into plain records.
import * as vscode from 'vscode';
import type { ExtensionRecord, ExtensionsPort } from '../nodes/extensionsNode';

type Manifest = Record<string, unknown>;

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
}

function str(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** `packageJSON.isBuiltin` is a runtime field (not in the d.ts); fall back to the app's extensions folder. */
export function isBuiltinExtension(extension: vscode.Extension<unknown>): boolean {
  const flag = (extension.packageJSON as Manifest | undefined)?.isBuiltin;
  if (typeof flag === 'boolean') {
    return flag;
  }
  const normalized = extension.extensionPath.replace(/\\/g, '/').toLowerCase();
  return normalized.startsWith(`${vscode.env.appRoot.replace(/\\/g, '/').toLowerCase()}/extensions/`);
}

function recordOf(extension: vscode.Extension<unknown>): ExtensionRecord {
  const manifest = (extension.packageJSON ?? {}) as Manifest;
  const repository = manifest.repository;
  const record: ExtensionRecord = {
    id: extension.id,
    displayName: str(manifest.displayName) || str(manifest.name) || extension.id,
    version: str(manifest.version),
    isActive: extension.isActive,
    builtin: isBuiltinExtension(extension),
    description: str(manifest.description),
    categories: strings(manifest.categories),
    name: str(manifest.name),
    publisher: str(manifest.publisher),
    path: extension.extensionPath,
    dependencies: strings(manifest.extensionDependencies),
    pack: strings(manifest.extensionPack),
    activationEvents: strings(manifest.activationEvents),
    contributes: typeof manifest.contributes === 'object' && manifest.contributes !== null ? (manifest.contributes as Record<string, unknown>) : {},
  };
  if (extension.extensionKind === vscode.ExtensionKind.UI) {
    record.kind = 'ui';
  } else if (extension.extensionKind === vscode.ExtensionKind.Workspace) {
    record.kind = 'workspace';
  }
  const repositoryUrl = typeof repository === 'string' ? repository : str((repository as { url?: unknown } | undefined)?.url);
  if (repositoryUrl) {
    record.repository = repositoryUrl;
  }
  return record;
}

export function createVsCodeExtensionsPort(): ExtensionsPort {
  return {
    all: () => vscode.extensions.all.map(recordOf),
    get: (id) => {
      const extension = vscode.extensions.getExtension(id);
      return extension ? recordOf(extension) : undefined;
    },
    activate: async (id) => {
      const extension = vscode.extensions.getExtension(id);
      if (!extension) {
        throw new Error(`Extension "${id}" is not installed or not enabled.`);
      }
      const exported: unknown = await extension.activate();
      const isObject = (typeof exported === 'object' && exported !== null) || typeof exported === 'function';
      return {
        exportsType: exported === null ? 'null' : typeof exported,
        exportKeys: isObject ? Object.keys(exported as object).slice(0, 20) : [],
      };
    },
  };
}
