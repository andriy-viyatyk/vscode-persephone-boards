// One job: the synthetic `click` and `type` actions (D8). Not trusted input: no pointer movement, no key stream.
import {
  PageCommandError,
  type ClickResult,
  type ParsedClickArgs,
  type ParsedTypeArgs,
  type TypeResult,
} from '../debug/pageCommandProtocol';
import { performClick } from './pageClick';
import type { PageEnv } from './pageDom';
import { selectIndex } from './pageForms';
import { requireActionable } from './pageGuards';
import { nextTask } from './pageIntrinsics';
import { pressEnter } from './pageKeyboard';
import { describeTarget, inputType, isContentEditable, isTextLikeInput } from './pageNaming';
import { resolveTarget, type RefTable, type ResolvedTarget } from './pageTargets';
import { tagOf } from './pageVisibility';

export { isExternalHref, enclosingAnchor, requireActionable } from './pageGuards';
export { performClick } from './pageClick';

/** `click`: a plain left click when no option is given; `force` skips the visible and enabled checks. */
export async function clickTarget(args: ParsedClickArgs, table: RefTable, env: PageEnv): Promise<ClickResult> {
  const resolved = resolveTarget(args.target, table, env);
  const { node } = resolved;
  const described = describeTarget(node, env);
  requireActionable(node, env, described, args.force === true);
  performClick(node, env, described, args);
  await nextTask(env);
  return withMatches({ ok: true, target: described }, resolved);
}

function withMatches<T extends object>(result: T, resolved: ResolvedTarget): T {
  return resolved.matches === undefined ? result : { ...result, matches: resolved.matches };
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
  if (args.submit && pressEnter(node, env) && isInput && node.form) {
    env.requestSubmit(node.form);
  }

  await nextTask(env);
  return withMatches({ ok: true, target: described, valueLength }, resolved);
}
