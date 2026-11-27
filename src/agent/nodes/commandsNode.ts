// One job: the `commands` node: find VS Code commands, show one, run one. Logic over `CommandsPort`;
// the `vscode` implementation is `vscode/commandsPort.ts`.
import { optionalLimit, requireString } from '../argChecks';
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import { toJsonSafe } from '../jsonSafe';
import type { ReviveFactory } from '../reviveArgs';
import { reviveArgs } from '../reviveArgs';
import { searchItems, suggestSimilar } from '../textSearch';
import { pendingNote, raceTimeout } from '../withTimeout';

export const EXECUTE_TIMEOUT_MS = 30_000;
const DEFAULT_LIMIT = 40;

export interface ContributedCommand {
  title?: string;
  category?: string;
  /** Id of the contributing extension. */
  extension: string;
}

export interface KeyBinding {
  key: string;
  when?: string;
}

export interface CommandsPort {
  getCommands(filterInternal: boolean): Promise<string[]>;
  execute(id: string, args: unknown[]): Promise<unknown>;
  contributed(): ReadonlyMap<string, ContributedCommand>;
  /** Default keybindings of this OS by command id; empty when unreadable. */
  defaultKeybindings(): Promise<ReadonlyMap<string, readonly KeyBinding[]>>;
  reviveFactory: ReviveFactory;
}

export interface CommandsNodeDeps {
  port: CommandsPort;
  timeoutMs?: number;
}

const HELP = [
  'VS Code commands: find a command by id words, then run it.',
  '- commands.search("split editor", limit?): read-only, no confirmation. Matches id, title and category words (camelCase ids are split: "split editor" finds workbench.action.splitEditor). Filter by extension with `ext:<id-part>`, e.g. commands.search("ext:vscode.git commit"). Public commands only (40 by default, max 100).',
  '- commands["workbench.action.splitEditor"]: read the command record (title when known, category, extension, default keybindings). Works for internal ids that start with "_" too.',
  '- commands.count: { total, public, withTitle }.',
  '- commands.execute("workbench.action.splitEditor", ...args): runs the command with the user\'s rights, so it asks for confirmation and is refused in Restricted Mode. Pass JSON args; revive VS Code types with { "$uri": "file:///c%3A/x.txt" }, { "$file": "C:\\\\x\\\\y.txt" }, { "$position": [line, character] }, { "$range": [startLine, startCharacter, endLine, endCharacter] }. Result: { executed, resultType, result? }. A command still waiting after 30 s (a dialog or quick pick) answers { pending: true } and is not cancelled.',
  'Not available: titles of core (workbench.*) commands (VS Code does not expose them; the id is the description) and the user\'s own keybindings.json (only defaults are shown).',
  'Installing an extension is commands.execute("workbench.extensions.installExtension", "publisher.name"); see the extensions node.',
].join('\n');

function resultType(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  return Array.isArray(value) ? 'array' : typeof value;
}

export interface CommandsNode extends IAiVisible {
  readonly count: Promise<{ total: number; public: number; withTitle: number }>;
  search(query?: unknown, limit?: unknown): Promise<Record<string, unknown>>;
  execute(id?: unknown, ...args: unknown[]): Promise<Record<string, unknown>>;
}

export function createCommandsNode(deps: CommandsNodeDeps): CommandsNode {
  const { port } = deps;
  const timeoutMs = deps.timeoutMs ?? EXECUTE_TIMEOUT_MS;

  const members: AgentMember[] = [
    {
      name: 'search',
      kind: 'method',
      readOnly: true,
      signature: 'search(query: string, limit = 40)',
      summary: 'Commands whose id, title or category contain every word (max 100). `ext:<id>` filters by extension.',
    },
    { name: 'count', kind: 'property', summary: 'Counts: { total, public, withTitle }.' },
    {
      name: 'execute',
      kind: 'method',
      signature: 'execute(id: string, ...args)',
      summary: 'Run a VS Code command with JSON args ($uri, $file, $position, $range revive VS Code types).',
      caution: "Runs any command with the user's rights (it can install extensions, delete files, run tasks). Waits at most 30 s.",
    },
  ];

  async function counts() {
    const [all, publicIds] = await Promise.all([port.getCommands(false), port.getCommands(true)]);
    const contributed = port.contributed();
    return { total: all.length, public: publicIds.length, withTitle: publicIds.filter((id) => contributed.get(id)?.title !== undefined).length };
  }

  async function suggestions(id: string): Promise<string[]> {
    const ids = await port.getCommands(true);
    return suggestSimilar(ids, id);
  }

  return {
    aiVision: {
      kind: 'Commands',
      summary: 'Find and run VS Code commands.',
      members,
      help: HELP,
      summarize: async () => ({ kind: 'Commands', ...(await counts()) }),
      index: (key) =>
        typeof key === 'string' ? commandRecord(port, key, suggestions) : undefined,
    },

    get count() {
      return counts();
    },

    async search(query?: unknown, limit?: unknown) {
      const text = requireString(query, 'query', 'commands.search("split editor")');
      const max = optionalLimit(limit, DEFAULT_LIMIT, 'commands.search("split editor", 10)');
      const [ids, keybindings] = await Promise.all([port.getCommands(true), port.defaultKeybindings()]);
      const contributed = port.contributed();
      const records = ids.map((id) => ({ id, info: contributed.get(id) }));
      const { total, items } = searchItems(records, text, {
        text: (record) => `${record.id} ${record.info?.title ?? ''} ${record.info?.category ?? ''}`,
        filters: { ext: (record, value) => record.info?.extension.toLowerCase().includes(value) === true },
        rank: (record, tokens, lowered) => {
          const id = record.id.toLowerCase();
          if (id === lowered) {
            return 0;
          }
          if (tokens.length > 0 && id.startsWith(tokens[0])) {
            return 1;
          }
          if (inOrder(id, tokens)) {
            return 2;
          }
          return titleMatches(record.info, tokens) ? 3 : 4;
        },
        limit: max,
      });
      const out: Record<string, unknown> = {
        query: text,
        total,
        shown: items.length,
        items: items.map((record) => {
          const item: Record<string, unknown> = { id: record.id };
          if (record.info?.title !== undefined) {
            item.title = record.info.title;
          }
          if (record.info?.category !== undefined) {
            item.category = record.info.category;
          }
          if (record.info) {
            item.extension = record.info.extension;
          }
          const first = keybindings.get(record.id)?.[0];
          if (first) {
            item.keys = first.key;
          }
          return item;
        }),
      };
      if (total > items.length) {
        out.note = `Showing ${items.length} of ${total}; narrow the query (more words, or ext:<id>).`;
      }
      return out;
    },

    async execute(id?: unknown, ...args: unknown[]) {
      const command = requireString(id, 'id', 'commands.execute("workbench.action.splitEditor")');
      const known = await port.getCommands(false);
      if (!known.includes(command)) {
        const near = await suggestions(command);
        throw new Error(
          `Unknown command "${command}".${near.length > 0 ? ` Did you mean ${near.map((item) => `"${item}"`).join(', ')}?` : ''} Find ids with commands.search("words").`,
        );
      }
      const revived = args.map((arg) => reviveArgs(arg, port.reviveFactory));
      const outcome = await raceTimeout(port.execute(command, revived), timeoutMs);
      if (!outcome.done) {
        return { executed: command, pending: true, note: pendingNote(timeoutMs) };
      }
      const out: Record<string, unknown> = { executed: command, resultType: resultType(outcome.value) };
      if (outcome.value !== undefined) {
        out.result = toJsonSafe(outcome.value);
      }
      return out;
    },
  };
}

function inOrder(id: string, tokens: readonly string[]): boolean {
  let from = 0;
  for (const token of tokens) {
    const at = id.indexOf(token, from);
    if (at < 0) {
      return false;
    }
    from = at + token.length;
  }
  return tokens.length > 0;
}

function titleMatches(info: ContributedCommand | undefined, tokens: readonly string[]): boolean {
  if (!info?.title) {
    return false;
  }
  const title = info.title.toLowerCase();
  return tokens.length > 0 && tokens.every((token) => title.includes(token));
}

// The index is async (keybindings), so "no such command" is a rejection that reads like the
// resolver's own "No item" answer.
async function commandRecord(port: CommandsPort, id: string, suggest: (id: string) => Promise<string[]>): Promise<unknown> {
  const all = await port.getCommands(false);
  if (!all.includes(id)) {
    const near = await suggest(id);
    throw new Error(`No item ${JSON.stringify(id)} in "commands".${near.length > 0 ? ` Did you mean ${near.map((item) => `"${item}"`).join(', ')}?` : ''}`);
  }
  const info = port.contributed().get(id);
  const bindings = (await port.defaultKeybindings()).get(id) ?? [];
  const record: Record<string, unknown> = {
    id,
    title: info?.title ?? null,
    category: info?.category ?? null,
    extension: info?.extension ?? null,
    internal: id.startsWith('_'),
    keybindings: bindings.map((binding) => (binding.when ? { key: binding.key, when: binding.when } : { key: binding.key })),
  };
  if (!info?.title) {
    record.note = 'No title is available from VS Code for built-in commands; the id is the description. Only default keybindings are shown, not the user\'s own.';
  }
  return record;
}
