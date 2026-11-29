// One job: the form-control actions `select`, `check` and `uncheck`, and the option matching `type` shares for a `<select>`.
import {
  PageCommandError,
  type CheckResult,
  type ParsedSelectArgs,
  type SelectResult,
  type TargetArgs,
} from '../debug/pageCommandProtocol';
import { performClick } from './pageClick';
import type { PageEnv, PageNode } from './pageDom';
import { requireActionable } from './pageGuards';
import { nextTask } from './pageIntrinsics';
import { collapse, describeTarget, inputType, isDisabled, optionLabel, quote } from './pageNaming';
import { resolveTarget, type RefTable } from './pageTargets';
import { isVisible, tagOf } from './pageVisibility';

const SELECTED_REPORT_MAX = 20;

/** The index of the option that matches `text`: by `value` first, then by its collapsed label. A miss lists up to 20 options. */
export function selectIndex(node: PageNode, text: string): number {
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

function optionValue(option: PageNode): string {
  return option.getAttribute('value') ?? optionLabel(option);
}

/** A disabled option, or one inside a disabled `<optgroup>`. */
function optionDisabled(option: PageNode): boolean {
  if (isDisabled(option)) {
    return true;
  }
  const parent = option.parentNode;
  return parent !== null && parent.nodeType === 1 && tagOf(parent) === 'optgroup' && isDisabled(parent);
}

function withMatches<T extends object>(result: T, matches: number | undefined): T {
  return matches === undefined ? result : { ...result, matches };
}

export async function selectOptions(args: ParsedSelectArgs, table: RefTable, env: PageEnv): Promise<SelectResult> {
  const resolved = resolveTarget(args.target, table, env);
  const { node } = resolved;
  const described = describeTarget(node, env);
  requireActionable(node, env, described);
  if (tagOf(node) !== 'select') {
    throw new PageCommandError('not-selectable', `${described} is not a <select>; use click for a custom dropdown, or type`);
  }
  const multiple = node.hasAttribute('multiple');
  const indices: number[] = [];
  for (const value of args.values) {
    const index = selectIndex(node, value);
    if (!indices.includes(index)) {
      indices.push(index);
    }
  }
  if (indices.length > 1 && !multiple) {
    throw new PageCommandError('invalid-params', 'Cannot select multiple values on a single-select element.');
  }
  const options = node.options ?? [];
  for (const index of indices) {
    if (optionDisabled(options[index])) {
      throw new PageCommandError('disabled', `option ${quote(optionLabel(options[index]))} of ${described} is disabled`);
    }
  }
  env.focus(node);
  if (multiple) {
    env.setSelectedOptions(node, indices);
  } else {
    env.setSelectedIndex(node, indices[0]);
  }
  env.dispatch(node, 'input');
  env.dispatch(node, 'change');
  await nextTask(env);
  const selected: string[] = [];
  for (let index = 0; index < options.length && selected.length < SELECTED_REPORT_MAX; index++) {
    if (options[index].selected === true) {
      selected.push(optionValue(options[index]));
    }
  }
  return withMatches({ ok: true, target: described, selected }, resolved.matches);
}

/** The associated label of a control: `labels[0]`, else the nearest `<label>` ancestor. */
function labelOf(node: PageNode): PageNode | undefined {
  const first = node.labels?.[0];
  if (first) {
    return first;
  }
  for (let current = node.parentNode; current && current.nodeType === 1; current = current.parentNode) {
    if (tagOf(current) === 'label') {
      return current;
    }
  }
  return undefined;
}

export async function setChecked(args: TargetArgs, desired: boolean, table: RefTable, env: PageEnv): Promise<CheckResult> {
  const resolved = resolveTarget(args.target, table, env);
  const { node } = resolved;
  const described = describeTarget(node, env);
  const type = tagOf(node) === 'input' ? inputType(node) : '';
  if (type !== 'checkbox' && type !== 'radio') {
    throw new PageCommandError(
      'not-checkable',
      `${described} is not a native checkbox or radio input; for a custom control use click and read its state in snapshot`,
    );
  }
  if (type === 'radio' && !desired) {
    throw new PageCommandError('invalid-params', 'A radio button cannot be unchecked.');
  }
  if (node.isConnected === false) {
    throw new PageCommandError('stale-ref', `${described} is no longer in the page; call snapshot again`);
  }
  if (node.checked === desired) {
    return withMatches({ ok: true, target: described, checked: desired, changed: false }, resolved.matches);
  }
  let clicked = node;
  let clickedDescription = described;
  try {
    requireActionable(node, env, described);
  } catch (error) {
    // a custom-styled control hides its input behind a visible label: the label click forwards activation natively
    const label = error instanceof PageCommandError && error.code === 'not-visible' ? labelOf(node) : undefined;
    if (!label || !isVisible(label, env)) {
      throw error;
    }
    clicked = label;
    clickedDescription = describeTarget(label, env);
  }
  performClick(clicked, env, clickedDescription);
  await nextTask(env);
  if (node.checked !== desired) {
    throw new PageCommandError('state-unchanged', `${described} did not become ${desired ? 'checked' : 'unchecked'}: the click did not change the checked state (a handler cancelled it?)`);
  }
  return withMatches({ ok: true, target: described, checked: desired, changed: true }, resolved.matches);
}
