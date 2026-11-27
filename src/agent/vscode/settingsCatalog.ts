// One job: the catalog of registered settings. Primary source: the workbench's settings schema
// (`vscode://schemas/settings/default`, an undocumented internal URI measured in 1.101); fallback:
// extension manifests plus the configuration tree (keys and defaults only for core settings).
// The parse functions are pure and exported for tests.
import * as vscode from 'vscode';

export type ScopeName = 'application' | 'machine' | 'application-machine' | 'window' | 'resource' | 'language-overridable' | 'machine-overridable';

export interface SettingDefinition {
  key: string;
  type?: string | string[];
  default?: unknown;
  description?: string;
  scope?: ScopeName;
  enum?: unknown[];
  enumDescriptions?: string[];
  minimum?: number;
  maximum?: number;
  deprecated?: string;
  /** Id of the contributing extension. */
  extension?: string;
}

export interface SettingsCatalog {
  source: 'schema' | 'package.json';
  byKey: Map<string, SettingDefinition>;
}

const SCOPE_BY_NUMBER: Record<number, ScopeName> = {
  1: 'application',
  2: 'machine',
  3: 'application-machine',
  4: 'window',
  5: 'resource',
  6: 'language-overridable',
  7: 'machine-overridable',
};
const SCOPE_NAMES = new Set<string>(Object.values(SCOPE_BY_NUMBER));

type Rec = Record<string, unknown>;

function isRec(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function scopeName(value: unknown): ScopeName | undefined {
  if (typeof value === 'number') {
    return SCOPE_BY_NUMBER[value];
  }
  return typeof value === 'string' && SCOPE_NAMES.has(value) ? (value as ScopeName) : undefined;
}

function cleanDescription(text: string): string {
  return text.replace(/`#([^#`]+)#`/g, '`$1`').replace(/#([A-Za-z][\w.-]*)#/g, '$1');
}

function definitionFrom(key: string, prop: Rec, extension?: string): SettingDefinition {
  const definition: SettingDefinition = { key };
  if (typeof prop.type === 'string' || (Array.isArray(prop.type) && prop.type.every((item) => typeof item === 'string'))) {
    definition.type = prop.type as string | string[];
  }
  if ('default' in prop) {
    definition.default = prop.default;
  }
  const description = typeof prop.description === 'string' ? prop.description : typeof prop.markdownDescription === 'string' ? prop.markdownDescription : undefined;
  if (description !== undefined) {
    definition.description = cleanDescription(description);
  }
  const scope = scopeName(prop.scope);
  if (scope) {
    definition.scope = scope;
  }
  if (Array.isArray(prop.enum)) {
    definition.enum = prop.enum;
  }
  const enumDescriptions = Array.isArray(prop.enumDescriptions) ? prop.enumDescriptions : Array.isArray(prop.markdownEnumDescriptions) ? prop.markdownEnumDescriptions : undefined;
  if (enumDescriptions) {
    definition.enumDescriptions = enumDescriptions.map((item) => cleanDescription(String(item)));
  }
  if (typeof prop.minimum === 'number') {
    definition.minimum = prop.minimum;
  }
  if (typeof prop.maximum === 'number') {
    definition.maximum = prop.maximum;
  }
  if (typeof prop.deprecationMessage === 'string') {
    definition.deprecated = prop.deprecationMessage;
  }
  const sourceId = isRec(prop.source) && typeof prop.source.id === 'string' ? prop.source.id : extension;
  if (sourceId) {
    definition.extension = sourceId;
  }
  return definition;
}

/** Parses the workbench settings schema; `undefined` when it does not look like one. */
export function parseSettingsSchema(json: unknown): SettingsCatalog | undefined {
  if (!isRec(json) || !isRec(json.properties)) {
    return undefined;
  }
  const defs = isRec(json.$defs) ? json.$defs : {};
  const byKey = new Map<string, SettingDefinition>();
  for (const [key, raw] of Object.entries(json.properties)) {
    if (key.startsWith('[') || !isRec(raw)) {
      continue;
    }
    let prop: Rec = raw;
    if (typeof raw.$ref === 'string') {
      const target = defs[raw.$ref.replace('#/$defs/', '')];
      const rest: Rec = { ...raw };
      delete rest.$ref;
      prop = isRec(target) ? { ...target, ...rest } : rest;
    }
    byKey.set(key, definitionFrom(key, prop));
  }
  return byKey.size > 0 ? { source: 'schema', byKey } : undefined;
}

export interface ManifestExtension {
  id: string;
  packageJSON: unknown;
}

/** Fallback catalog: manifest `contributes.configuration` plus the configuration tree for core keys. */
export function catalogFromPackageJson(extensions: readonly ManifestExtension[], configObject: Rec): SettingsCatalog {
  const byKey = new Map<string, SettingDefinition>();
  for (const extension of extensions) {
    const configuration = isRec(extension.packageJSON) && isRec(extension.packageJSON.contributes) ? extension.packageJSON.contributes.configuration : undefined;
    const sections = Array.isArray(configuration) ? configuration : configuration === undefined ? [] : [configuration];
    for (const section of sections) {
      if (!isRec(section) || !isRec(section.properties)) {
        continue;
      }
      for (const [key, prop] of Object.entries(section.properties)) {
        if (isRec(prop)) {
          byKey.set(key, definitionFrom(key, prop, extension.id));
        }
      }
    }
  }
  for (const [top, value] of Object.entries(configObject)) {
    if (typeof value === 'function') {
      continue;
    }
    if (isRec(value)) {
      for (const [sub, subValue] of Object.entries(value)) {
        const key = `${top}.${sub}`;
        if (typeof subValue !== 'function' && !byKey.has(key)) {
          byKey.set(key, { key, default: subValue });
        }
      }
    } else if (!byKey.has(top)) {
      byKey.set(top, { key: top, default: value });
    }
  }
  return { source: 'package.json', byKey };
}

const SCHEMA_URI = 'vscode://schemas/settings/default';

export async function loadSettingsCatalog(): Promise<SettingsCatalog> {
  try {
    const bytes = await vscode.workspace.fs.readFile(vscode.Uri.parse(SCHEMA_URI));
    const parsed = parseSettingsSchema(JSON.parse(Buffer.from(bytes).toString('utf8')));
    if (parsed) {
      return parsed;
    }
  } catch {
    // fall through to the manifest-based catalog
  }
  return catalogFromPackageJson(vscode.extensions.all, vscode.workspace.getConfiguration() as unknown as Rec);
}
