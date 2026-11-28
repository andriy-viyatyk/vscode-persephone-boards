// One job: the synthetic `click` and `type` actions (D8). Not trusted input: no pointer movement, no key stream.
import {
  PageCommandError,
  type ClickResult,
  type ParsedTypeArgs,
  type TargetArgs,
  type TypeResult,
} from '../debug/pageCommandProtocol';
import type { PageEnv, PageNode } from './pageDom';
import { nextTask } from './pageIntrinsics';
import { collapse, describeTarget, inputType, isContentEditable, isDisabled, isTextLikeInput, optionLabel, quote } from './pageNaming';
import { resolveTarget, type RefTable, type ResolvedTarget } from './pageTargets';
import { isVisible, tagOf } from './pageVisibility';

function requireActionable(node: PageNode, env: PageEnv, target: string): void {
  if (node.isConnected === false) {
    throw new PageCommandError('stale-ref', `${target} is no longer in the page; call snapshot again`);
  }
  if (!isVisible(node, env)) {
    throw new PageCommandError('not-visible', `${target} is not visible; scroll to it or open the section that contains it`);
  }
  if (isDisabled(node)) {
    throw new PageCommandError('disabled', `${target} is disabled`);
  }
}

/** The `<a href>` the node is, or sits inside. */
function enclosingAnchor(node: PageNode): PageNode | undefined {
  for (let current: PageNode | null = node; current && current.nodeType === 1; current = current.parentNode) {
    if (tagOf(current) === 'a' && current.hasAttribute('href')) {
      return current;
    }
  }
  return undefined;
}

/** True when following the href would leave the page: any scheme, `//host`, a root-relative or `..` path. */
export function isExternalHref(href: string): boolean {
  const value = href.trim();
  if (value === '' || value.startsWith('#')) {
    return false;
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//') || value.startsWith('/') || value.startsWith('\\')) {
    return true;
  }
  return value.split(/[?#]/)[0].split('/').includes('..');
}

export async function clickTarget(args: TargetArgs, table: RefTable, env: PageEnv): Promise<ClickResult> {
  const resolved = resolveTarget(args.target, table, env);
  const { node } = resolved;
  const described = describeTarget(node, env);
  requireActionable(node, env, described);
  const anchor = enclosingAnchor(node);
  const href = anchor?.getAttribute('href');
  if (anchor && href !== null && href !== undefined && isExternalHref(href)) {
    throw new PageCommandError(
      'external-link',
      `${described} links to ${quote(href)}, which leaves the board; not clicked (the href is shown in the snapshot)`,
    );
  }
  env.scrollIntoView(node);
  env.focus(node);
  env.dispatch(node, 'mousedown');
  env.dispatch(node, 'mouseup');
  env.nativeClick(node);
  await nextTask(env);
  return withMatches({ ok: true, target: described }, resolved);
}

function withMatches<T extends object>(result: T, resolved: ResolvedTarget): T {
  return resolved.matches === undefined ? result : { ...result, matches: resolved.matches };
}

function selectIndex(node: PageNode, text: string): number {
  const options = node.options ?? [];
  for (let index = 0; index < options.length; index++) {
    if (options[index].getAttribute('value') === text || options[index].value === text) {
      return index;
    }
  }
  for (let index = 0; index < options.length; index++) {
    if (optionLabel(options[index]) === collapse(text) || options[index].textContent === text) {
      return index;
    }
  }
  const labels: string[] = [];
  for (let index = 0; index < options.length && index < 20; index++) {
    labels.push(quote(optionLabel(options[index])));
  }
  throw new PageCommandError('invalid-params', `no option matches ${quote(text)}; options: ${labels.join(', ')}`);
}

export async function typeInto(args: ParsedTypeArgs, table: RefTable, env: PageEnv): Promise<TypeResult> {
  const resolved = resolveTarget(args.target, table, env);
  const { node } = resolved;
  const described = describeTarget(node, env);
  requireActionable(node, env, described);
  const tag = tagOf(node);
  const isInput = tag === 'input';
  const isSelect = tag === 'select';
  const editable = isTextLikeInput(node) || tag === 'textarea' || isSelect || isContentEditable(node);
  if (!editable) {
    const hint = isInput && ['checkbox', 'radio', 'button', 'submit', 'reset', 'image'].includes(inputType(node)) ? '; use click' : '';
    throw new PageCommandError('not-editable', `${described} cannot be typed into${hint}`);
  }
  if ((isInput || tag === 'textarea') && node.hasAttribute('readonly')) {
    throw new PageCommandError('not-editable', `${described} is read-only`);
  }
  env.focus(node);
  let valueLength: number;
  if (isSelect) {
    env.setSelectedIndex(node, selectIndex(node, args.text));
    valueLength = (node.value ?? '').length;
    env.dispatch(node, 'input');
    env.dispatch(node, 'change');
  } else if (isInput || tag === 'textarea') {
    const next = args.clear ? args.text : `${node.value ?? ''}${args.text}`;
    env.setValue(node, next);
    valueLength = next.length;
    env.dispatch(node, 'input', { inputType: 'insertText', data: args.text });
    env.dispatch(node, 'change');
  } else {
    const next = args.clear ? args.text : `${node.textContent ?? ''}${args.text}`;
    env.setText(node, next);
    valueLength = next.length;
    env.dispatch(node, 'input', { inputType: 'insertText', data: args.text });
  }
  if (args.submit) {
    const keyInit = { key: 'Enter' };
    const notPrevented = env.dispatch(node, 'keydown', keyInit);
    env.dispatch(node, 'keypress', keyInit);
    env.dispatch(node, 'keyup', keyInit);
    if (notPrevented && isInput && node.form) {
      env.requestSubmit(node.form);
    }
  }
  await nextTask(env);
  return withMatches({ ok: true, target: described, valueLength }, resolved);
}
