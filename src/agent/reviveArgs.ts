// One job: turn the JSON forms `{ "$uri": ... }` etc. in call arguments into real objects through an
// injected factory (the `vscode` factory lives next to the commands port). Pure: no `vscode` import.

export interface ReviveFactory {
  uri(value: string): unknown;
  file(path: string): unknown;
  position(line: number, character: number): unknown;
  range(startLine: number, startCharacter: number, endLine: number, endCharacter: number): unknown;
}

const EXAMPLES: Record<string, string> = {
  $uri: '{ "$uri": "file:///c%3A/x.txt" }',
  $file: '{ "$file": "C:\\\\x\\\\y.txt" }',
  $position: '{ "$position": [0, 0] }',
  $range: '{ "$range": [0, 0, 1, 0] }',
};

function numbers(value: unknown, count: number, form: string): number[] {
  if (!Array.isArray(value) || value.length !== count || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    throw new Error(`Malformed ${form}: expected an array of ${count} numbers, e.g. ${EXAMPLES[form]}.`);
  }
  return value as number[];
}

function text(value: unknown, form: string): string {
  if (typeof value !== 'string' || value === '') {
    throw new Error(`Malformed ${form}: expected a non-empty string, e.g. ${EXAMPLES[form]}.`);
  }
  return value;
}

export function reviveArgs(value: unknown, factory: ReviveFactory): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => reviveArgs(item, factory));
  }
  if (typeof value !== 'object' || value === null) {
    return value;
  }
  const keys = Object.keys(value);
  if (keys.length === 1) {
    const form = keys[0];
    const payload = (value as Record<string, unknown>)[form];
    switch (form) {
      case '$uri':
        return factory.uri(text(payload, form));
      case '$file':
        return factory.file(text(payload, form));
      case '$position': {
        const [line, character] = numbers(payload, 2, form);
        return factory.position(line, character);
      }
      case '$range': {
        const [a, b, c, d] = numbers(payload, 4, form);
        return factory.range(a, b, c, d);
      }
      default:
        break;
    }
  }
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    out[key] = reviveArgs((value as Record<string, unknown>)[key], factory);
  }
  return out;
}
