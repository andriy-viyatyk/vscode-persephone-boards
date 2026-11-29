// One job: carry the live form state of the page into the cloned tree. `modern-screenshot` copies only a `value` attribute;
// a textarea's content, a select's chosen option and a checkbox's `checked` would be lost. Pure over structural types.
import type { PageNode } from './pageDom';

/** The part of a cloned element this module writes (a real element in the page, a plain fake in tests). */
export interface CloneTarget {
  nodeType?: number;
  tagName?: string;
  textContent: string | null;
  options?: ArrayLike<{ setAttribute(name: string, value: string): void; removeAttribute(name: string): void }>;
  indeterminate?: boolean;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
}

/** Copies the state of `original` onto `clone`; returns a note when the two do not match. */
export function copyFormState(original: PageNode & { indeterminate?: boolean }, clone: CloneTarget): string | undefined {
  const tag = (original.tagName ?? '').toLowerCase();
  if (tag === 'textarea') {
    clone.textContent = original.value ?? '';
    return undefined;
  }
  if (tag === 'select') {
    const from = original.options;
    const to = clone.options;
    if (!from || !to || from.length !== to.length) {
      return 'form state not matched: a select has a different option list in the copy';
    }
    for (let index = 0; index < from.length; index++) {
      if (from[index].selected) {
        to[index].setAttribute('selected', '');
      } else {
        to[index].removeAttribute('selected');
      }
    }
    return undefined;
  }
  if (tag === 'input') {
    const type = (original.getAttribute('type') ?? 'text').toLowerCase();
    if (type === 'checkbox' || type === 'radio') {
      if (original.checked) {
        clone.setAttribute('checked', '');
      } else {
        clone.removeAttribute('checked');
      }
      if (original.indeterminate) {
        clone.indeterminate = true;
      }
    } else if (type !== 'file') {
      clone.setAttribute('value', original.value ?? '');
    }
  }
  return undefined;
}

export interface FormStateTracker {
  /** `filter` hook: an original element is about to be cloned (pre-order). */
  enter(original: PageNode): void;
  /** `onCloneEachNode` hook: the clone of the most recently entered open element is finished (post-order); returns that original. */
  leave(clone: CloneTarget): PageNode;
  notes(): string[];
}

/**
 * The library calls `filter(original)` before it clones an element and `onCloneEachNode(clone)` after the element's
 * children are done, so the two calls nest like parentheses: a stack pairs them exactly (this replaces the plan's
 * "order index" pairing, which cannot work: one is pre-order and the other post-order). The root is never filtered, so it is
 * what is left when the stack is empty.
 */
export function createFormStateTracker(root: PageNode): FormStateTracker {
  const open: PageNode[] = [];
  const notes = new Set<string>();
  return {
    enter: (original) => {
      open.push(original);
    },
    leave: (clone) => {
      const original = open.pop() ?? root;
      const note = copyFormState(original, clone);
      if (note) {
        notes.add(note);
      }
      return original;
    },
    notes: () => [...notes],
  };
}
