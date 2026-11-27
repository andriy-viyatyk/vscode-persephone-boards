// One job: the `settings` node: read, search, change and reset VS Code settings. Logic over
// `SettingsPort`; the `vscode` implementation is `vscode/settingsPort.ts`.
import * as path from 'node:path';
import { optionalEnum, optionalLimit, optionalString, requireString } from '../argChecks';
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import { toJsonSafe } from '../jsonSafe';
import { searchItems, suggestSimilar, truncateText } from '../textSearch';
import type { SettingDefinition, SettingsCatalog } from '../vscode/settingsCatalog';

const DEFAULT_LIMIT = 25;
const LANGUAGE_SCAN_LIMIT = 30;

export interface InspectResult {
  key?: string;
  defaultValue?: unknown;
  globalValue?: unknown;
  workspaceValue?: unknown;
  workspaceFolderValue?: unknown;
  defaultLanguageValue?: unknown;
  globalLanguageValue?: unknown;
  workspaceLanguageValue?: unknown;
  workspaceFolderLanguageValue?: unknown;
  languageIds?: string[];
}

export type SettingsTarget = 'user' | 'workspace';

export interface WorkspaceInfo {
  folders: string[];
  workspaceFile?: string;
  trusted: boolean;
}

export interface SettingsPort {
  loadCatalog(): Promise<SettingsCatalog>;
  inspect(key: string, language?: string): InspectResult | undefined;
  get(key: string, language?: string): unknown;
  update(key: string, value: unknown, target: SettingsTarget, language?: string): Promise<void>;
  languages(): Promise<string[]>;
  workspaceInfo(): WorkspaceInfo;
}

export interface SettingsNodeDeps {
  port: SettingsPort;
}

const HELP = [
  'VS Code settings (core and extensions): read the effective value and every layer, search, change, reset.',
  '- settings.search("font size", limit?): read-only, no confirmation. Matches key and description words (max 100, 25 by default). `ext:<id>` filters by contributing extension.',
  '- settings["editor.fontSize"]: effective value, layers (default, user, workspace, folder), language overrides, definition (type, enum, description). An unknown key answers didYouMean; a section such as settings["editor"] lists its keys. Read the raw language block with settings["[markdown]"].',
  '- settings.update("editor.fontSize", 15, target?, language?): confirmed and refused in Restricted Mode. target is "user" or "workspace"; by default it is workspace when a folder/workspace is open (a committed .vscode/settings.json) and user otherwise; application/machine settings always go to user. language (e.g. "markdown") writes under "[markdown]". The value is checked against the setting type, enum and range. Object settings are replaced, not merged: read the current value first.',
  '- settings.reset("editor.fontSize", target?, language?): removes the value from one layer (confirmed).',
  'Not available: folder-level (multi-root) targets; settings that no extension registered.',
].join('\n');

type Rec = Record<string, unknown>;

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function jsonType(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (Array.isArray(value)) {
    return 'array';
  }
  return typeof value;
}

function typeMatches(type: string, value: unknown): boolean {
  switch (type) {
    case 'integer':
      return typeof value === 'number' && Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    default:
      return jsonType(value) === type;
  }
}

export function validateSettingValue(definition: SettingDefinition, value: unknown): void {
  const example = `settings.update("${definition.key}", <value>)`;
  const types = definition.type === undefined ? [] : Array.isArray(definition.type) ? definition.type : [definition.type];
  if (types.length > 0 && !types.some((type) => typeMatches(type, value))) {
    throw new Error(`Invalid value for "${definition.key}": expected ${types.join(' or ')}, got ${jsonType(value)} ${truncateText(JSON.stringify(value) ?? 'undefined', 60)}. Example: ${example}`);
  }
  if (definition.enum && !definition.enum.some((item) => same(item, value))) {
    throw new Error(`Invalid value for "${definition.key}": must be one of ${definition.enum.map((item) => JSON.stringify(item)).join(', ')}, got ${JSON.stringify(value)}.`);
  }
  if (typeof value === 'number') {
    if (definition.minimum !== undefined && value < definition.minimum) {
      throw new Error(`Invalid value for "${definition.key}": ${value} is below the minimum ${definition.minimum}.`);
    }
    if (definition.maximum !== undefined && value > definition.maximum) {
      throw new Error(`Invalid value for "${definition.key}": ${value} is above the maximum ${definition.maximum}.`);
    }
  }
}

type LayerName = 'default' | 'user' | 'workspace' | 'folder';

function layersOf(inspected: InspectResult | undefined, language: boolean): Partial<Record<LayerName, unknown>> {
  const i = inspected ?? {};
  const raw: [LayerName, unknown][] = language
    ? [
        ['default', i.defaultLanguageValue],
        ['user', i.globalLanguageValue],
        ['workspace', i.workspaceLanguageValue],
        ['folder', i.workspaceFolderLanguageValue],
      ]
    : [
        ['default', i.defaultValue],
        ['user', i.globalValue],
        ['workspace', i.workspaceValue],
        ['folder', i.workspaceFolderValue],
      ];
  const out: Partial<Record<LayerName, unknown>> = {};
  for (const [name, value] of raw) {
    if (value !== undefined) {
      out[name] = value;
    }
  }
  return out;
}

function compactDefault(value: unknown): unknown {
  const json = JSON.stringify(value);
  return json !== undefined && json.length > 80 ? truncateText(json, 80) : value;
}

export interface SettingsNode extends IAiVisible {
  search(query?: unknown, limit?: unknown): Promise<Record<string, unknown>>;
  update(key?: unknown, value?: unknown, target?: unknown, language?: unknown): Promise<Record<string, unknown>>;
  reset(key?: unknown, target?: unknown, language?: unknown): Promise<Record<string, unknown>>;
}

export function createSettingsNode(deps: SettingsNodeDeps): SettingsNode {
  const { port } = deps;

  const members: AgentMember[] = [
    {
      name: 'search',
      kind: 'method',
      readOnly: true,
      signature: 'search(query: string, limit = 25)',
      summary: 'Settings by key or description words, core and extensions (max 100). `ext:<id>` filters by extension.',
    },
    {
      name: 'update',
      kind: 'method',
      signature: 'update(key: string, value, target?: "user" | "workspace", language?: string)',
      summary: 'Write a setting. Default target: workspace when a folder is open, else user.',
      caution: 'Persists to settings.json (a workspace write goes into the project\'s .vscode/settings.json); some settings run programs.',
    },
    {
      name: 'reset',
      kind: 'method',
      signature: 'reset(key: string, target?: "user" | "workspace", language?: string)',
      summary: 'Remove the value from one layer (back to the lower layer or the default).',
      caution: 'Edits settings.json.',
    },
  ];

  async function didYouMean(catalog: SettingsCatalog, key: string): Promise<string[]> {
    return suggestSimilar([...catalog.byKey.keys()], key);
  }

  function sectionKeys(catalog: SettingsCatalog, key: string): string[] {
    const prefix = `${key}.`;
    return [...catalog.byKey.keys()].filter((candidate) => candidate.startsWith(prefix));
  }

  function isKnown(catalog: SettingsCatalog, key: string): boolean {
    if (catalog.byKey.has(key)) {
      return true;
    }
    if (sectionKeys(catalog, key).length >= 2) {
      return false;
    }
    const inspected = port.inspect(key);
    return inspected?.defaultValue !== undefined;
  }

  async function detail(key: string): Promise<unknown> {
    const catalog = await port.loadCatalog();
    const definition = catalog.byKey.get(key);
    if (!definition) {
      const section = sectionKeys(catalog, key);
      if (section.length >= 2) {
        return {
          key,
          section: true,
          total: section.length,
          keys: section.slice(0, 50),
          note: section.length > 50 ? `Showing 50 of ${section.length} keys; use settings.search("${key} <word>").` : 'Read one with settings["<key>"].',
        };
      }
      if (!isKnown(catalog, key)) {
        return { key, known: false, didYouMean: await didYouMean(catalog, key), note: 'Not a registered setting; VS Code refuses to write it.' };
      }
    }
    const inspected = port.inspect(key);
    const layers = layersOf(inspected, false);
    const order: LayerName[] = ['folder', 'workspace', 'user', 'default'];
    const effectiveFrom = order.find((name) => name in layers) ?? 'default';
    const out: Rec = {
      key,
      known: true,
      value: toJsonSafe(port.get(key)),
      effectiveFrom,
      layers: toJsonSafe(layers),
    };
    const overrides: Rec = {};
    const defaults: string[] = [];
    for (const language of (inspected?.languageIds ?? []).slice(0, LANGUAGE_SCAN_LIMIT)) {
      const perLanguage = layersOf(port.inspect(key, language), true);
      if (perLanguage.default !== undefined) {
        defaults.push(language);
      }
      const own: Partial<Record<LayerName, unknown>> = { ...perLanguage };
      delete own.default;
      if (Object.keys(own).length > 0) {
        overrides[language] = toJsonSafe(own);
      }
    }
    if (Object.keys(overrides).length > 0) {
      out.languageOverrides = overrides;
    }
    if (defaults.length > 0) {
      out.languageDefaults = defaults;
    }
    if (definition) {
      const shown: Rec = { ...definition };
      delete shown.key;
      delete shown.default;
      if (definition.description !== undefined) {
        shown.description = truncateText(definition.description, 1500);
      }
      out.definition = toJsonSafe(shown);
    }
    const info = port.workspaceInfo();
    const workspaceOpen = info.folders.length > 0 || info.workspaceFile !== undefined;
    out.update = `settings.update("${key}", <value>) writes to ${workspaceOpen && !machineOnly(definition) ? 'workspace (a folder is open); target "user" is also possible' : 'user'}`;
    return out;
  }

  function machineOnly(definition: SettingDefinition | undefined): boolean {
    return definition?.scope === 'application' || definition?.scope === 'machine' || definition?.scope === 'application-machine';
  }

  async function prepare(key: unknown, targetArg: unknown, languageArg: unknown, call: string) {
    const settingKey = requireString(key, 'key', call);
    const language = optionalString(languageArg, 'language', 'settings.update("editor.tabSize", 2, "workspace", "markdown")');
    const requested = optionalEnum(targetArg, 'target', ['user', 'workspace'] as const, call);
    if (language !== undefined && !(await port.languages()).includes(language)) {
      throw new Error(`Unknown language id "${language}". Use an id such as "markdown", "typescript" or "json".`);
    }
    const catalog = await port.loadCatalog();
    if (!isKnown(catalog, settingKey)) {
      const near = await didYouMean(catalog, settingKey);
      const section = sectionKeys(catalog, settingKey).length >= 2;
      throw new Error(
        section
          ? `"${settingKey}" is a section, not a setting; write a leaf setting such as ${sectionKeys(catalog, settingKey).slice(0, 3).map((item) => `"${item}"`).join(', ')}.`
          : `"${settingKey}" is not a registered setting; VS Code refuses to write it.${near.length > 0 ? ` Did you mean ${near.map((item) => `"${item}"`).join(', ')}?` : ''}`,
      );
    }
    const definition = catalog.byKey.get(settingKey);
    const info = port.workspaceInfo();
    const workspaceOpen = info.folders.length > 0 || info.workspaceFile !== undefined;
    let target: SettingsTarget;
    let targetReason: string;
    if (requested === 'workspace') {
      if (!workspaceOpen) {
        throw new Error('Cannot use target "workspace": no folder or workspace is open. Use target "user".');
      }
      if (machineOnly(definition)) {
        throw new Error(`Cannot use target "workspace" for "${settingKey}": its scope is ${definition?.scope}, so only user settings can hold it.`);
      }
      target = 'workspace';
      targetReason = 'requested';
    } else if (requested === 'user') {
      target = 'user';
      targetReason = 'requested';
    } else if (machineOnly(definition)) {
      target = 'user';
      targetReason = `setting scope is ${definition?.scope}: only user settings can hold it`;
    } else if (workspaceOpen) {
      target = 'workspace';
      targetReason = info.folders.length > 0 ? 'a folder is open' : 'a workspace is open';
    } else {
      target = 'user';
      targetReason = 'no folder or workspace is open';
    }
    return { key: settingKey, language, target, targetReason, definition, info };
  }

  async function write(
    prepared: Awaited<ReturnType<typeof prepare>>,
    value: unknown,
  ): Promise<{ previous: unknown; previousDefined: boolean; effectiveValue: unknown; after: Partial<Record<LayerName, unknown>> }> {
    const { key, language, target } = prepared;
    const layerName: LayerName = target === 'user' ? 'user' : 'workspace';
    const previous = layersOf(port.inspect(key, language), language !== undefined)[layerName];
    try {
      await port.update(key, value, target, language);
    } catch (error) {
      const label = target === 'user' ? 'user' : 'workspace';
      throw new Error(`Could not write ${key} to ${label}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
    }
    return {
      previous: previous === undefined ? null : toJsonSafe(previous),
      previousDefined: previous !== undefined,
      effectiveValue: toJsonSafe(port.get(key, language)),
      after: layersOf(port.inspect(key, language), language !== undefined),
    };
  }

  return {
    aiVision: {
      kind: 'Settings',
      summary: 'Read, search and change VS Code settings.',
      members,
      help: HELP,
      summarize: async () => {
        const catalog = await port.loadCatalog();
        const info = port.workspaceInfo();
        return { kind: 'Settings', catalog: catalog.source, total: catalog.byKey.size, workspaceOpen: info.folders.length > 0 || info.workspaceFile !== undefined, trusted: info.trusted };
      },
      index: (key) => (typeof key === 'string' ? detail(key) : undefined),
    },

    async search(query?: unknown, limit?: unknown) {
      const text = requireString(query, 'query', 'settings.search("font size")');
      const max = optionalLimit(limit, DEFAULT_LIMIT, 'settings.search("font size", 10)');
      const catalog = await port.loadCatalog();
      const { total, items } = searchItems([...catalog.byKey.values()], text, {
        text: (definition) => `${definition.key} ${definition.description ?? ''} ${(definition.enum ?? []).filter((item) => typeof item === 'string').join(' ')}`,
        filters: { ext: (definition, value) => definition.extension?.toLowerCase().includes(value) === true },
        rank: (definition, tokens, lowered) => {
          const key = definition.key.toLowerCase();
          if (key === lowered) {
            return 0;
          }
          if (key.endsWith(lowered)) {
            return 1;
          }
          const keyText = `${key} ${key.replace(/[._-]/g, ' ')}`;
          return tokens.length > 0 && tokens.every((token) => keyText.includes(token) || searchableKey(definition.key).includes(token)) ? 2 : 3;
        },
        limit: max,
      });
      const out: Rec = {
        query: text,
        catalog: catalog.source,
        total,
        shown: items.length,
        items: items.map((definition) => {
          const item: Rec = { key: definition.key };
          if (definition.type !== undefined) {
            item.type = definition.type;
          }
          if ('default' in definition) {
            item.default = toJsonSafe(compactDefault(definition.default));
          }
          if (definition.description !== undefined) {
            item.description = truncateText(definition.description, 160);
          }
          if (definition.scope) {
            item.scope = definition.scope;
          }
          if (definition.extension) {
            item.extension = definition.extension;
          }
          return item;
        }),
      };
      const notes: string[] = [];
      if (total > items.length) {
        notes.push(`Showing ${items.length} of ${total}; narrow the query (more words, or ext:<id>).`);
      }
      if (catalog.source === 'package.json') {
        notes.push('The full settings catalog was not available: core settings have no description or type here.');
      }
      if (notes.length > 0) {
        out.note = notes.join(' ');
      }
      return out;
    },

    async update(key?: unknown, value?: unknown, target?: unknown, language?: unknown) {
      const prepared = await prepare(key, target, language, 'settings.update("editor.fontSize", 15)');
      if (value === undefined) {
        throw new Error('"value" is required. To remove a value use settings.reset(key). Example: settings.update("editor.fontSize", 15)');
      }
      if (prepared.definition) {
        validateSettingValue(prepared.definition, value);
      }
      const result = await write(prepared, value);
      const out: Rec = { key: prepared.key, target: prepared.target, targetReason: prepared.targetReason };
      if (prepared.language) {
        out.language = prepared.language;
      }
      const file = settingsFile(prepared.target, prepared.info);
      if (file) {
        out.file = file;
      }
      out.previous = result.previous;
      out.previousDefined = result.previousDefined;
      out.value = toJsonSafe(value);
      out.effectiveValue = result.effectiveValue;
      if (!same(result.effectiveValue, toJsonSafe(value))) {
        const higher: LayerName[] = prepared.target === 'user' ? ['folder', 'workspace'] : ['folder'];
        const shadow = higher.find((name) => name in result.after);
        if (shadow) {
          out.shadowedBy = shadow;
        }
      }
      return out;
    },

    async reset(key?: unknown, target?: unknown, language?: unknown) {
      const prepared = await prepare(key, target, language, 'settings.reset("editor.fontSize")');
      const layerName: LayerName = prepared.target === 'user' ? 'user' : 'workspace';
      const existing = layersOf(port.inspect(prepared.key, prepared.language), prepared.language !== undefined)[layerName];
      if (existing === undefined) {
        return {
          key: prepared.key,
          target: prepared.target,
          removed: null,
          removedDefined: false,
          effectiveValue: toJsonSafe(port.get(prepared.key, prepared.language)),
          note: `No value in the ${prepared.target} layer; nothing changed.`,
        };
      }
      const result = await write(prepared, undefined);
      return {
        key: prepared.key,
        target: prepared.target,
        removed: result.previous,
        removedDefined: true,
        effectiveValue: result.effectiveValue,
      };
    },
  };
}

function searchableKey(key: string): string {
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[._-]+/g, ' ').toLowerCase();
}

function settingsFile(target: SettingsTarget, info: WorkspaceInfo): string | undefined {
  if (target === 'workspace' && info.folders.length === 1 && info.workspaceFile === undefined) {
    return path.join(info.folders[0], '.vscode', 'settings.json');
  }
  return undefined;
}
