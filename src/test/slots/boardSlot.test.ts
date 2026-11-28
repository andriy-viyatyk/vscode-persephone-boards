import * as assert from 'assert';
import * as vscode from 'vscode';
import type { BoardEntry } from '../../board/boardEntry';
import type { BoardPanelHooks } from '../../host/boardPanelHooks';
import { PageRegistry } from '../../debug/pageRegistry';
import { LivePanelRegistry } from '../../host/livePanelRegistry';
import { BoardSlot } from '../../slots/boardSlot';
import { SlotChoices } from '../../slots/slotChoices';
import { SlotContext } from '../../slots/slotContext';
import { SLOTS } from '../../slots/slotTable';
import { registerSlotViews } from '../../slots/slotViewProvider';
import { FakeMemento } from '../helpers/fakeMemento';
import { FakeWebviewView, boardEntryAt, makeBoardFolder } from '../helpers/fakeWebview';

const extensionUri = vscode.Uri.file(process.cwd());
const SIDEBAR1 = SLOTS[0];
const SIDEBAR2 = SLOTS[1];

class FakeRegistry {
  entries: BoardEntry[];
  refreshes = 0;
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChange = this.emitter.event;
  constructor(entries: BoardEntry[]) {
    this.entries = entries;
  }
  get(key: string): BoardEntry | undefined {
    return this.entries.find((entry) => entry.key === key);
  }
  list(): readonly BoardEntry[] {
    return this.entries;
  }
  async refresh(): Promise<void> {
    this.refreshes++;
  }
  change(entries: BoardEntry[]): void {
    this.entries = entries;
    this.emitter.fire();
  }
}

function setup(entries: BoardEntry[], memento = new FakeMemento(), focused = true) {
  const registry = new FakeRegistry(entries);
  const keys = new Map<string, boolean>();
  const modes: (string | undefined)[] = [];
  const attached: string[] = [];
  const detached: string[] = [];
  const hooks: BoardPanelHooks = {
    beforeLoad: async (_entry, host) => void modes.push(host.mode),
    attach: (_target, entry, host) => {
      attached.push(`${entry.id}@${host.kind}`);
      return { dispose: () => void detached.push(entry.id) };
    },
  };
  const livePanels = new LivePanelRegistry();
  const pages = new PageRegistry();
  const choices = new SlotChoices(memento);
  const contextKeys = new SlotContext((key, value) => void keys.set(key, value));
  const slot = (definition = SIDEBAR1) =>
    new BoardSlot(definition, {
      registry,
      choices,
      contextKeys,
      context: { extensionUri, hooks, livePanels, pages, log: { warn: () => undefined } },
      isFocused: () => focused,
    });
  return { registry, keys, modes, attached, detached, livePanels, pages, choices, slot, memento };
}

suite('BoardSlot', () => {
  const folderA = makeBoardFolder('slot-a');
  const folderB = makeBoardFolder('slot-b');
  const a = boardEntryAt(folderA, 'board-a', 'Board A');
  const b = boardEntryAt(folderB, 'board-b', 'Board B');

  test('a resolved view never has empty content (blank page with a CSP until a board loads)', () => {
    const env = setup([a]);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    assert.match(view.webview.html, /Content-Security-Policy/);
    slot.dispose();
  });

  test('assign before resolve loads on resolve', async () => {
    const env = setup([a]);
    const slot = env.slot();
    await slot.assign(a);
    assert.strictEqual(env.keys.get(SIDEBAR1.contextKey), true);
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.idle();
    assert.strictEqual(view.title, 'Board A');
    assert.match(view.webview.html, /board-key/);
    assert.deepStrictEqual(env.attached, ['board-a@view']);
    slot.dispose();
  });

  test('assign after resolve loads at once with the board options; the mode is ask-again once, then by window focus', async () => {
    const env = setup([a], new FakeMemento(), false);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.assign(a);
    await slot.idle();
    assert.strictEqual(view.title, 'Board A');
    assert.ok(view.webview.options.localResourceRoots?.some((root) => root.fsPath === a.folder.fsPath));
    assert.strictEqual(view.webview.options.enableScripts, true);
    // A second resolve (the user hid and showed the view) is not user-initiated: toast in an unfocused window.
    const second = new FakeWebviewView();
    slot.resolveWebviewView(second.asView());
    await slot.idle();
    assert.deepStrictEqual(env.modes, ['ask-again', 'toast']);
    slot.dispose();
    const focusedEnv = setup([a]);
    const focusedSlot = focusedEnv.slot();
    await focusedSlot.assign(a);
    focusedSlot.resolveWebviewView(new FakeWebviewView().asView());
    await focusedSlot.idle();
    focusedSlot.resolveWebviewView(new FakeWebviewView().asView());
    await focusedSlot.idle();
    assert.deepStrictEqual(focusedEnv.modes, ['ask-again', 'ask']);
    focusedSlot.dispose();
  });

  test('a resolved view registers a view page; hiding removes it; resolving again yields a new id', async () => {
    const env = setup([a]);
    const slot = env.slot();
    await slot.assign(a);
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.idle();
    assert.deepStrictEqual(
      env.pages.list().map((page) => [page.id, page.kind, page.slot]),
      [['p1', 'view', SIDEBAR1.id]],
    );
    view.hide();
    assert.strictEqual(env.pages.list().length, 0);
    const second = new FakeWebviewView();
    slot.resolveWebviewView(second.asView());
    await slot.idle();
    assert.deepStrictEqual(env.pages.list().map((page) => page.id), ['p2']);
    slot.dispose();
    assert.strictEqual(env.pages.list().length, 0);
  });

  test('clear disposes the session, blanks the page, drops the key and the stored choice', async () => {
    const env = setup([a]);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.assign(a);
    await slot.idle();
    await slot.clear();
    assert.deepStrictEqual(env.detached, ['board-a']);
    assert.ok(!view.webview.html.includes('<script'), 'blank page has no board');
    assert.ok(view.webview.html.includes('Content-Security-Policy'));
    assert.strictEqual(env.keys.get(SIDEBAR1.contextKey), false);
    assert.strictEqual(env.choices.get('sidebar1'), undefined);
    assert.strictEqual(env.livePanels.size, 0);
    slot.dispose();
  });

  test('hiding the view keeps the choice and ends the session; a new view loads again', async () => {
    const env = setup([a]);
    const slot = env.slot();
    const first = new FakeWebviewView();
    slot.resolveWebviewView(first.asView());
    await slot.assign(a);
    await slot.idle();
    first.hide();
    assert.deepStrictEqual(env.detached, ['board-a']);
    assert.ok(slot.filled);
    assert.ok(env.choices.get('sidebar1'));
    const second = new FakeWebviewView();
    slot.resolveWebviewView(second.asView());
    await slot.idle();
    assert.match(second.webview.html, /board-key/);
    assert.strictEqual(env.attached.length, 2);
    slot.dispose();
  });

  test('switching boards in the same view disposes the old session', async () => {
    const env = setup([a, b]);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.assign(a);
    await slot.idle();
    await slot.assign(b);
    await slot.idle();
    assert.strictEqual(view.title, 'Board B');
    assert.deepStrictEqual(env.detached, ['board-a']);
    assert.match(view.webview.html, new RegExp('board-b'));
    slot.dispose();
  });

  test('a missing board shows the unavailable page and keeps the key; it loads when the board appears', async () => {
    const memento = new FakeMemento();
    await new SlotChoices(memento).set('sidebar1', { boardKey: a.key, boardId: a.id });
    const env = setup([], memento);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.idle();
    assert.strictEqual(view.title, 'Board unavailable');
    assert.match(view.webview.html, /board-a/);
    assert.match(view.webview.html, /Remove Board from View/);
    assert.ok(slot.filled);
    assert.strictEqual(env.attached.length, 0);
    assert.ok(env.registry.refreshes >= 1);
    env.registry.entries = [a];
    slot.onRegistryChanged();
    await slot.idle();
    assert.strictEqual(view.title, 'Board A');
    assert.match(view.webview.html, /board-key/);
    slot.dispose();
  });

  test('a running board that goes away stops and shows the unavailable page; it loads again when it comes back', async () => {
    const env = setup([a]);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.assign(a);
    await slot.idle();
    env.registry.entries = [];
    slot.onRegistryChanged();
    assert.deepStrictEqual(env.detached, ['board-a']);
    assert.strictEqual(view.title, 'Board unavailable');
    assert.match(view.webview.html, /Remove Board from View/);
    assert.ok(slot.filled);
    env.registry.entries = [a];
    slot.onRegistryChanged();
    await slot.idle();
    assert.strictEqual(view.title, 'Board A');
    assert.match(view.webview.html, /board-key/);
    slot.dispose();
  });

  test('a board that becomes incompatible stops and shows the unavailable page; it loads again when fixed', async () => {
    const env = setup([a]);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.assign(a);
    await slot.idle();
    env.registry.entries = [{ ...a, incompatible: 'Requires bridge 9.0.0 or newer (current 1.67.0).' }];
    slot.onRegistryChanged();
    assert.deepStrictEqual(env.detached, ['board-a']);
    assert.strictEqual(view.title, 'Board unavailable');
    env.registry.entries = [a];
    slot.onRegistryChanged();
    await slot.idle();
    assert.strictEqual(view.title, 'Board A');
    slot.dispose();
  });

  test('a rename updates the title without reloading the page', async () => {
    const env = setup([a]);
    const slot = env.slot();
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.assign(a);
    await slot.idle();
    const count = view.webview.htmlHistory.length;
    env.registry.entries = [{ ...a, name: 'Renamed' }];
    slot.onRegistryChanged();
    assert.strictEqual(view.title, 'Renamed');
    assert.strictEqual(view.webview.htmlHistory.length, count);
    slot.dispose();
  });

  test('two slots do not share sessions', async () => {
    const env = setup([a, b]);
    const first = env.slot(SIDEBAR1);
    const second = env.slot(SIDEBAR2);
    const firstView = new FakeWebviewView();
    const secondView = new FakeWebviewView();
    first.resolveWebviewView(firstView.asView());
    second.resolveWebviewView(secondView.asView());
    await first.assign(a);
    await second.assign(b);
    await Promise.all([first.idle(), second.idle()]);
    await first.clear();
    assert.deepStrictEqual(env.detached, ['board-a']);
    assert.strictEqual(secondView.title, 'Board B');
    assert.match(secondView.webview.html, /board-key/);
    first.dispose();
    second.dispose();
  });

  test('reveal shows a resolved view, else focuses the view id', async () => {
    const env = setup([a]);
    const commands: string[] = [];
    const slot = new BoardSlot(SIDEBAR1, {
      registry: env.registry,
      choices: env.choices,
      contextKeys: new SlotContext(() => undefined),
      context: { extensionUri, log: { warn: () => undefined } },
      executeCommand: async (command) => void commands.push(command),
    });
    await slot.reveal();
    assert.deepStrictEqual(commands, [`${SIDEBAR1.viewId}.focus`]);
    const view = new FakeWebviewView();
    slot.resolveWebviewView(view.asView());
    await slot.reveal();
    assert.strictEqual(view.shown, 1);
    slot.dispose();
  });
});

suite('registerSlotViews', () => {
  test('applies stored choices to the context keys and exposes assignments (no providers registered)', async () => {
    const a = boardEntryAt(makeBoardFolder('slot-m'), 'board-m', 'Board M');
    const memento = new FakeMemento();
    await new SlotChoices(memento).set('panel1', { boardKey: a.key, boardId: a.id });
    const registry = new FakeRegistry([a]);
    const keys = new Map<string, boolean>();
    const manager = await registerSlotViews({
      registry,
      context: { extensionUri, log: { warn: () => undefined } },
      workspaceState: memento,
      registerProviders: false,
      setContextKey: (key, value) => void keys.set(key, value),
    });
    assert.strictEqual(keys.size, SLOTS.length);
    assert.strictEqual(keys.get('persephoneBoards.slot.panel1.filled'), true);
    assert.strictEqual(keys.get('persephoneBoards.slot.sidebar1.filled'), false);
    assert.deepStrictEqual(manager.assignments(), { panel1: a.key });
    await manager.clear(SLOTS[3]);
    assert.deepStrictEqual(manager.assignments(), {});
    manager.dispose();
  });
});
