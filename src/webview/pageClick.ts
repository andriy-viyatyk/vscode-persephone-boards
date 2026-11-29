// One job: the click event sequence on a node (button, click count, modifiers). Shared by `click`, `check` and the keyboard
// activation of `pressKey`. Not trusted input: dispatched events only.
import type { ClickButton, ModifierName } from '../debug/pageCommandProtocol';
import type { EventInit, PageEnv, PageNode } from './pageDom';
import { refuseExternalLink } from './pageGuards';

export interface ClickOptions {
  button?: ClickButton;
  clickCount?: number;
  modifiers?: readonly ModifierName[];
}

/** The `ctrlKey` / `shiftKey` / `altKey` / `metaKey` init fields of a modifier set. */
export function modifierFlags(modifiers: readonly ModifierName[]): EventInit {
  return {
    ctrlKey: modifiers.includes('Control'),
    shiftKey: modifiers.includes('Shift'),
    altKey: modifiers.includes('Alt'),
    metaKey: modifiers.includes('Meta'),
  };
}

const BUTTON_NUMBER: Record<ClickButton, number> = { left: 0, middle: 1, right: 2 };
const BUTTON_MASK: Record<ClickButton, number> = { left: 1, middle: 4, right: 2 };

/**
 * Refuses a link that leaves the board, scrolls to and focuses the node, then dispatches the sequence. With no options
 * (a plain left click) it is mousedown, mouseup and `HTMLElement.click()`, so activation behaviour runs natively.
 */
export function performClick(node: PageNode, env: PageEnv, described: string, options: ClickOptions = {}): void {
  refuseExternalLink(node, described);
  env.scrollIntoView(node);
  env.focus(node);
  const button = options.button ?? 'left';
  const count = options.clickCount ?? 1;
  const modifiers = options.modifiers ?? [];
  if (button === 'left' && count === 1 && modifiers.length === 0) {
    env.dispatch(node, 'mousedown');
    env.dispatch(node, 'mouseup');
    env.nativeClick(node);
    return;
  }
  const flags = modifierFlags(modifiers);
  const buttonNumber = BUTTON_NUMBER[button];
  for (let number = 1; number <= count; number++) {
    env.dispatch(node, 'mousedown', { ...flags, button: buttonNumber, buttons: BUTTON_MASK[button], detail: number });
    env.dispatch(node, 'mouseup', { ...flags, button: buttonNumber, buttons: 0, detail: number });
    const last: EventInit = { ...flags, button: buttonNumber, buttons: 0, detail: number };
    if (button === 'left') {
      env.dispatch(node, 'click', last);
    } else if (button === 'right') {
      env.dispatch(node, 'contextmenu', last);
    } else {
      env.dispatch(node, 'auxclick', last);
    }
  }
  if (button === 'left' && count >= 2) {
    env.dispatch(node, 'dblclick', { ...flags, button: 0, buttons: 0, detail: count });
  }
}
