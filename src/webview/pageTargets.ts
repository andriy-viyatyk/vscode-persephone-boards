// One job: turn a `target` (a ref from the last snapshot or a CSS selector) into a DOM node (D3, D4).
import { PageCommandError, REF_PATTERN } from '../debug/pageCommandProtocol';
import type { PageEnv, PageNode } from './pageDom';

export function isRefTarget(target: string): boolean {
  return REF_PATTERN.test(target);
}

/** Refs of one page load. The counter never resets, so an old ref can never point at a different element. */
export class RefTable {
  private counter = 0;
  private snapshots = 0;
  private firstOfSnapshot = 0;
  private readonly nodes = new Map<number, PageNode>();

  /** Starts a new snapshot (replacing the table); returns its number. */
  begin(): number {
    this.snapshots++;
    this.nodes.clear();
    this.firstOfSnapshot = this.counter + 1;
    return this.snapshots;
  }

  /** The number the next `issue` will hand out. */
  peek(): number {
    return this.counter + 1;
  }

  issue(node: PageNode): string {
    this.counter++;
    this.nodes.set(this.counter, node);
    return `e${this.counter}`;
  }

  get issued(): number {
    return this.nodes.size;
  }

  resolve(ref: string): PageNode {
    if (this.snapshots === 0) {
      throw new PageCommandError('no-snapshot', `ref ${ref} used before any snapshot in this page load; call snapshot first`);
    }
    const number = Number(ref.slice(1));
    const node = number >= this.firstOfSnapshot ? this.nodes.get(number) : undefined;
    if (!node) {
      throw new PageCommandError('stale-ref', `ref ${ref} is from an older snapshot or unknown; call snapshot again`);
    }
    if (node.isConnected === false) {
      throw new PageCommandError('stale-ref', `ref ${ref} is no longer in the page; call snapshot again`);
    }
    return node;
  }
}

export interface ResolvedTarget {
  node: PageNode;
  /** How many elements the selector matched (selectors only), so an ambiguous selector is visible. */
  matches?: number;
}

export function resolveTarget(target: string, table: RefTable, env: PageEnv): ResolvedTarget {
  if (isRefTarget(target)) {
    return { node: table.resolve(target) };
  }
  let node: PageNode | null;
  let matches: number;
  try {
    node = env.querySelector(target);
    matches = node ? env.queryAll(target).length : 0;
  } catch (error) {
    throw new PageCommandError('invalid-selector', `invalid selector "${target}": ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!node) {
    throw new PageCommandError('not-found', `no element matches "${target}"`);
  }
  return { node, matches };
}
