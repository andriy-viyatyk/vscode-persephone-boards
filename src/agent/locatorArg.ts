// One job: normalise a page-action locator argument to the string the page commands take. A locator is a ref or CSS selector
// string, or Persephone's `{ ref: "e12" }`. Persephone's role/name/text/label locators are not supported here. Pure.
import { REF_PATTERN } from '../debug/pageCommandProtocol';

const UNSUPPORTED_ENGINE = /^(text|role|label|placeholder|testid|title|alt|ref)=/i;
const HINT = 'Use a ref from snapshot() ("e12" or { ref: "e12" }) or a CSS selector; role, name, text and label locators are not supported here.';

export function requireLocator(value: unknown, name: string, example: string): string {
  if (typeof value === 'string') {
    if (value.trim() === '') {
      throw new Error(`"${name}" must be a non-empty string, got an empty string. Example: ${example}`);
    }
    const engine = UNSUPPORTED_ENGINE.exec(value);
    if (engine) {
      throw new Error(`"${name}" starts with "${engine[0]}", a Persephone locator engine that is not supported here. ${HINT} Example: ${example}`);
    }
    return value;
  }
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    const keys = Object.keys(value);
    const ref = (value as { ref?: unknown }).ref;
    if (keys.length === 1 && keys[0] === 'ref' && typeof ref === 'string' && REF_PATTERN.test(ref)) {
      return ref;
    }
    throw new Error(`"${name}" object locators other than { ref: "e12" } are not supported (got keys: ${keys.join(', ') || 'none'}). ${HINT} Example: ${example}`);
  }
  const kind = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  throw new Error(`"${name}" must be a non-empty string (a ref or CSS selector) or { ref }, got ${kind}. Example: ${example}`);
}
