// One job: role, name, state and "gets a ref" rules for one element (D5, D7). Not the accessibility-tree algorithm.
import type { PageEnv, PageNode } from './pageDom';
import { tagOf } from './pageVisibility';

const INTERACTIVE_ROLES: ReadonlySet<string> = new Set([
  'button', 'link', 'checkbox', 'radio', 'switch', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'combobox',
  'textbox', 'searchbox', 'slider', 'spinbutton', 'treeitem',
]);

const NAME_BY_CONTENT_TAGS: ReadonlySet<string> = new Set(['button', 'a', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'option', 'summary']);
const NAME_BY_CONTENT_ROLES: ReadonlySet<string> = new Set([
  'button', 'link', 'heading', 'option', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'treeitem', 'switch',
]);
const TEXT_INPUT_TYPES: ReadonlySet<string> = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);
const NAME_MAX = 80;
const VALUE_MAX = 80;
const HREF_MAX = 120;
const OPTIONS_MAX = 10;

export function collapse(text: string | null | undefined): string {
  return (text ?? '').replace(/\s+/g, ' ').trim();
}

export function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

/** Double-quoted with `\` and `"` escaped (no `JSON`: a board may replace it). */
export function quote(text: string): string {
  return `"${text.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function inputType(node: PageNode): string {
  return (node.getAttribute('type') ?? 'text').toLowerCase();
}

export function isTextLikeInput(node: PageNode): boolean {
  return tagOf(node) === 'input' && TEXT_INPUT_TYPES.has(inputType(node));
}

export function isContentEditable(node: PageNode): boolean {
  const value = node.getAttribute('contenteditable');
  return value !== null && value.toLowerCase() !== 'false';
}

export function isDisabled(node: PageNode): boolean {
  return node.disabled === true || node.hasAttribute('disabled');
}

export function roleOf(node: PageNode): string | undefined {
  const explicit = node.getAttribute('role');
  if (explicit !== null && explicit.trim() !== '') {
    return explicit.trim().split(/\s+/)[0].toLowerCase();
  }
  const tag = tagOf(node);
  switch (tag) {
    case 'a':
      return node.hasAttribute('href') ? 'link' : undefined;
    case 'button':
    case 'summary':
      return 'button';
    case 'input': {
      const type = inputType(node);
      if (type === 'checkbox' || type === 'radio') {
        return type;
      }
      if (type === 'button' || type === 'submit' || type === 'reset' || type === 'image') {
        return 'button';
      }
      if (type === 'range') {
        return 'slider';
      }
      if (type === 'number') {
        return 'spinbutton';
      }
      if (type === 'search') {
        return 'searchbox';
      }
      return TEXT_INPUT_TYPES.has(type) ? 'textbox' : 'input';
    }
    case 'select':
      return 'combobox';
    case 'textarea':
      return 'textbox';
    case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
      return 'heading';
    case 'ul': case 'ol':
      return 'list';
    case 'li':
      return 'listitem';
    case 'table':
      return 'table';
    case 'tr':
      return 'row';
    case 'td':
      return 'cell';
    case 'th':
      return 'columnheader';
    case 'img':
      return 'img';
    case 'nav':
      return 'navigation';
    case 'main':
      return 'main';
    case 'form':
      return 'form';
    case 'option':
      return 'option';
    case 'iframe':
      return 'iframe';
    default:
      return undefined;
  }
}

export function isFormControl(node: PageNode): boolean {
  const tag = tagOf(node);
  return tag === 'input' || tag === 'select' || tag === 'textarea';
}

/** Elements whose name is their own text, so their text is not printed again as a child. */
export function isNamedByContent(node: PageNode, hasRef: boolean): boolean {
  if (NAME_BY_CONTENT_TAGS.has(tagOf(node))) {
    return true;
  }
  const role = node.getAttribute('role');
  if (role !== null && NAME_BY_CONTENT_ROLES.has(role.trim().split(/\s+/)[0].toLowerCase())) {
    return true;
  }
  return hasRef && !isFormControl(node);
}

export function nameOf(node: PageNode, env: PageEnv, byContent: boolean): string {
  const label = collapse(node.getAttribute('aria-label'));
  if (label !== '') {
    return cut(label, NAME_MAX);
  }
  const labelledBy = (node.getAttribute('aria-labelledby') ?? '').trim().split(/\s+/)[0];
  if (labelledBy !== '') {
    const target = env.getById(labelledBy);
    const text = target ? collapse(target.textContent) : '';
    if (text !== '') {
      return cut(text, NAME_MAX);
    }
  }
  const labels = node.labels;
  if (labels && labels.length > 0) {
    const text = collapse(labels[0].textContent);
    if (text !== '') {
      return cut(text, NAME_MAX);
    }
  }
  if (byContent) {
    // Before `title`: VS Code sets `title` to the href on every link of a webview.
    const content = cut(collapse(node.textContent), NAME_MAX);
    if (content !== '') {
      return content;
    }
  }
  for (const attribute of ['alt', 'title', 'placeholder']) {
    const text = collapse(node.getAttribute(attribute));
    if (text !== '') {
      return cut(text, NAME_MAX);
    }
  }
  return '';
}

/** The visible label of an `<option>`. */
export function optionLabel(option: PageNode): string {
  return collapse(option.textContent);
}

/** The state words of D7 after the ref, in a fixed order. `value` is never printed for password inputs. */
export function statesOf(node: PageNode, name: string): string[] {
  const states: string[] = [];
  const tag = tagOf(node);
  const type = tag === 'input' ? inputType(node) : '';
  const hasValue = tag === 'textarea' || tag === 'select' || (tag === 'input' && TEXT_INPUT_TYPES.has(type));
  if (roleOf(node) === 'heading') {
    const explicitLevel = node.getAttribute('aria-level');
    const level = explicitLevel ?? (/^h[1-6]$/.test(tag) ? tag.slice(1) : '');
    if (level !== '') {
      states.push(`level=${level}`);
    }
  }
  if (hasValue && type !== 'password' && typeof node.value === 'string' && node.value !== '') {
    states.push(`value=${quote(cut(node.value, VALUE_MAX))}`);
  }
  const placeholder = collapse(node.getAttribute('placeholder'));
  if (placeholder !== '' && cut(placeholder, NAME_MAX) !== name && hasValue) {
    states.push(`placeholder=${quote(cut(placeholder, VALUE_MAX))}`);
  }
  if (node.checked === true || node.getAttribute('aria-checked') === 'true') {
    states.push('checked');
  }
  if (tag === 'option' && node.selected === true) {
    states.push('selected');
  }
  if (isDisabled(node)) {
    states.push('disabled');
  }
  if (node.hasAttribute('readonly')) {
    states.push('readonly');
  }
  if (node.hasAttribute('required')) {
    states.push('required');
  }
  const expanded = node.getAttribute('aria-expanded');
  if (expanded === 'true' || expanded === 'false') {
    states.push(`expanded=${expanded}`);
  }
  const pressed = node.getAttribute('aria-pressed');
  if (pressed === 'true') {
    states.push('pressed');
  }
  const href = node.getAttribute('href');
  if (tag === 'a' && href !== null) {
    states.push(`href=${quote(cut(href, HREF_MAX))}`);
  }
  const src = node.getAttribute('src');
  if (tag === 'iframe' && src !== null) {
    states.push(`src=${quote(cut(src, HREF_MAX))}`);
  }
  if (tag === 'select' && node.options) {
    const labels: string[] = [];
    for (let index = 0; index < Math.min(node.options.length, OPTIONS_MAX); index++) {
      labels.push(quote(optionLabel(node.options[index])));
    }
    const more = node.options.length > OPTIONS_MAX ? `,...+${node.options.length - OPTIONS_MAX}` : '';
    states.push(`options=[${labels.join(',')}${more}]`);
  }
  return states;
}

/** D5: does this (visible) element get a ref. */
export function wantsRef(node: PageNode, env: PageEnv): boolean {
  const tag = tagOf(node);
  if (tag === 'label') {
    return false;
  }
  if (tag === 'a') {
    if (node.hasAttribute('href')) {
      return true;
    }
  } else if (tag === 'button' || tag === 'select' || tag === 'textarea' || tag === 'summary') {
    return true;
  } else if (tag === 'input') {
    return inputType(node) !== 'hidden';
  }
  if (isContentEditable(node)) {
    return true;
  }
  const tabindex = node.getAttribute('tabindex');
  if (tabindex !== null && Number.parseInt(tabindex, 10) >= 0) {
    return true;
  }
  const explicitRole = node.getAttribute('role');
  if (explicitRole !== null && INTERACTIVE_ROLES.has(explicitRole.trim().split(/\s+/)[0].toLowerCase())) {
    return true;
  }
  if (node.hasAttribute('onclick')) {
    return true;
  }
  if (env.getStyle(node).cursor === 'pointer') {
    const parent = node.parentNode;
    return !(parent && parent.nodeType === 1 && env.getStyle(parent).cursor === 'pointer');
  }
  return false;
}

/** `<tag> "name"`: how an action result names its target. */
export function describeTarget(node: PageNode, env: PageEnv): string {
  const name = nameOf(node, env, true);
  return name === '' ? `<${tagOf(node)}>` : `<${tagOf(node)}> ${quote(name)}`;
}
