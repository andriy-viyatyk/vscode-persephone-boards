// One job: the `extensions` node: look at installed extensions and activate one. Logic over
// `ExtensionsPort`; the `vscode` implementation is `vscode/extensionsPort.ts`. No install/uninstall
// members: that is `commands.execute("workbench.extensions.installExtension", ...)`.
import { optionalLimit, requireString } from '../argChecks';
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import { searchItems, suggestSimilar, truncateText } from '../textSearch';

const DEFAULT_LIMIT = 25;

export interface ExtensionRecord {
  id: string;
  displayName: string;
  version: string;
  isActive: boolean;
  builtin: boolean;
  description: string;
  categories: string[];
  name: string;
  publisher: string;
  kind?: 'ui' | 'workspace';
  path: string;
  repository?: string;
  dependencies: string[];
  pack: string[];
  activationEvents: string[];
  /** The manifest's `contributes` object. */
  contributes: Record<string, unknown>;
}

export interface ActivationInfo {
  exportsType: string;
  exportKeys: string[];
}

export interface ExtensionsPort {
  all(): ExtensionRecord[];
  /** Case-insensitive; `undefined` when not installed or not enabled. */
  get(id: string): ExtensionRecord | undefined;
  activate(id: string): Promise<ActivationInfo>;
}

export interface ExtensionsNodeDeps {
  port: ExtensionsPort;
}

const HELP = [
  'Installed (and enabled) VS Code extensions.',
  '- extensions.search("git", limit?): read-only, no confirmation. Words match id, name, description and categories; filters `is:active`, `is:inactive`, `is:builtin`, `is:user` (extensions.search("is:user") lists what the user installed). 25 by default, max 100.',
  '- extensions["vscode.git"]: detail (case-insensitive id): version, path, categories, dependencies, activation events, contribution counts per point.',
  '- extensions.count: { total, builtin, user, active }.',
  '- extensions.activate("vscode.git"): runs the extension\'s activation code (confirmed, refused in Restricted Mode); answers only the type and key names of its exports.',
  'An extension\'s commands and settings are one step away: commands.search("ext:<id>") and settings.search("ext:<id>").',
  'Installing or uninstalling has no member here: commands.execute("workbench.extensions.installExtension", "publisher.name") (the user confirms it); the new extension appears in the next search.',
  'Not available: disabled extensions (VS Code does not list them to extensions).',
].join('\n');

function itemOf(record: ExtensionRecord) {
  return {
    id: record.id,
    displayName: record.displayName,
    version: record.version,
    isActive: record.isActive,
    builtin: record.builtin,
    description: truncateText(record.description, 140),
  };
}

function contributionSummary(contributes: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [point, value] of Object.entries(contributes)) {
    if ((point === 'languages' || point === 'themes') && Array.isArray(value)) {
      const ids = value
        .map((entry) => (entry as { id?: unknown; label?: unknown } | undefined)?.id ?? (entry as { label?: unknown } | undefined)?.label)
        .filter((id): id is string => typeof id === 'string');
      out[point] = ids.slice(0, 20);
    } else if (point === 'configuration') {
      out[point] = configurationCount(value);
    } else if (Array.isArray(value)) {
      out[point] = value.length;
    } else if (typeof value === 'object' && value !== null) {
      out[point] = Object.keys(value).length;
    } else {
      out[point] = 1;
    }
  }
  return out;
}

export interface ExtensionsNode extends IAiVisible {
  readonly count: { total: number; builtin: number; user: number; active: number };
  search(query?: unknown, limit?: unknown): Record<string, unknown>;
  activate(id?: unknown): Promise<Record<string, unknown>>;
}

function configurationCount(value: unknown): number {
  const sections = Array.isArray(value) ? value : [value];
  return sections.reduce<number>((sum, section) => {
    const properties = (section as { properties?: unknown } | undefined)?.properties;
    return sum + (typeof properties === 'object' && properties !== null ? Object.keys(properties).length : 0);
  }, 0);
}

export function createExtensionsNode(deps: ExtensionsNodeDeps): ExtensionsNode {
  const { port } = deps;

  const members: AgentMember[] = [
    {
      name: 'search',
      kind: 'method',
      readOnly: true,
      signature: 'search(query: string, limit = 25)',
      summary: 'Extensions by id, name, description or category words (max 100). Filters: is:active, is:inactive, is:builtin, is:user.',
    },
    { name: 'count', kind: 'property', summary: 'Counts: { total, builtin, user, active }.' },
    {
      name: 'activate',
      kind: 'method',
      signature: 'activate(id: string)',
      summary: 'Activate an extension (no-op when already active).',
      caution: "Runs the extension's activation code.",
    },
  ];

  function counts() {
    const all = port.all();
    return {
      total: all.length,
      builtin: all.filter((record) => record.builtin).length,
      user: all.filter((record) => !record.builtin).length,
      active: all.filter((record) => record.isActive).length,
    };
  }

  function suggestions(id: string): string[] {
    return suggestSimilar(
      port.all().map((record) => record.id),
      id,
    );
  }

  return {
    aiVision: {
      kind: 'Extensions',
      summary: 'Look at installed extensions.',
      members,
      help: HELP,
      summarize: () => ({ kind: 'Extensions', ...counts() }),
      index: (key) => {
        if (typeof key !== 'string') {
          return undefined;
        }
        const record = port.get(key);
        if (!record) {
          return undefined;
        }
        const out: Record<string, unknown> = {
          ...itemOf(record),
          description: truncateText(record.description, 1500),
          name: record.name,
          publisher: record.publisher,
          categories: record.categories,
          kind: record.kind ?? null,
          path: record.path,
          dependencies: record.dependencies,
          pack: record.pack,
          activationEvents: { total: record.activationEvents.length, first: record.activationEvents.slice(0, 20) },
          contributes: contributionSummary(record.contributes),
          see: `commands.search("ext:${record.id}"), settings.search("ext:${record.id}")`,
        };
        if (record.repository) {
          out.repository = record.repository;
        }
        return out;
      },
    },

    get count() {
      return counts();
    },

    search(query?: unknown, limit?: unknown) {
      const text = requireString(query, 'query', 'extensions.search("git")');
      const max = optionalLimit(limit, DEFAULT_LIMIT, 'extensions.search("git", 10)');
      const { total, items } = searchItems(port.all(), text, {
        text: (record) => `${record.id} ${record.displayName} ${record.description} ${record.categories.join(' ')}`,
        filters: {
          is: (record, value) =>
            (value === 'active' && record.isActive) || (value === 'inactive' && !record.isActive) || (value === 'builtin' && record.builtin) || (value === 'user' && !record.builtin),
        },
        rank: (record, tokens, lowered) => {
          const id = record.id.toLowerCase();
          if (id === lowered) {
            return 0;
          }
          if (tokens.length > 0 && tokens.every((token) => id.includes(token))) {
            return 1;
          }
          return tokens.length > 0 && tokens.every((token) => record.displayName.toLowerCase().includes(token)) ? 2 : 3;
        },
        limit: max,
      });
      const out: Record<string, unknown> = { query: text, total, shown: items.length, items: items.map(itemOf) };
      if (total > items.length) {
        out.note = `Showing ${items.length} of ${total}; narrow the query.`;
      }
      return out;
    },

    async activate(id?: unknown) {
      const wanted = requireString(id, 'id', 'extensions.activate("vscode.git")');
      const record = port.get(wanted);
      if (!record) {
        const near = suggestions(wanted);
        throw new Error(`Extension "${wanted}" is not installed or not enabled.${near.length > 0 ? ` Did you mean ${near.map((item) => `"${item}"`).join(', ')}?` : ''}`);
      }
      if (record.isActive) {
        return { id: record.id, isActive: true, alreadyActive: true };
      }
      const started = Date.now();
      const info = await port.activate(record.id);
      return {
        id: record.id,
        isActive: true,
        activationMs: Date.now() - started,
        exportsType: info.exportsType,
        exportKeys: info.exportKeys.slice(0, 20),
      };
    },
  };
}
