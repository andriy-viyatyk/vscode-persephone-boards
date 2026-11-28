// One job: the rules for a board name chosen by the agent (folder name and manifest name). Pure: no `vscode` import.

export const MAX_BOARD_NAME_CHARS = 64;

const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A Windows device name, with or without an extension (`NUL`, `nul.txt`). */
export function isReservedWindowsName(name: string): boolean {
  return RESERVED.test(name.split('.')[0]);
}

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Returns `name` when it is a valid board name; throws the agent-facing message otherwise. */
export function validateBoardName(name: unknown): string {
  const message = `"name" must be 1-64 letters, digits, ".", "_" or "-" and start with a letter or digit. Example: boards.create("todo-counter")`;
  if (typeof name !== 'string' || name.length === 0 || name.length > MAX_BOARD_NAME_CHARS) {
    throw new Error(message);
  }
  if (!NAME_PATTERN.test(name) || name.endsWith('.')) {
    throw new Error(message);
  }
  if (isReservedWindowsName(name)) {
    throw new Error(`"${name}" is a reserved Windows device name. ${message}`);
  }
  return name;
}
