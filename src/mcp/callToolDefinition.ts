// One job: the `call` tool definition (name, description, input schema) as pure data. The bridge bundles it,
// so it must not import the adapter or `ai-vision`. The schema equals the chat tool's (a test compares it with package.json).

export const CALL_TOOL_NAME = 'call';

export const CALL_INPUT_SCHEMA = {
  type: 'object',
  properties: {
    path: {
      type: 'string',
      description: 'Dotted path into the tree. Empty or omitted returns the overview.',
    },
    args: {
      type: 'array',
      description: 'Arguments for the method named by the last path segment. Pass [] to call a method with no arguments.',
      items: {},
    },
    value: {
      description: 'A value to assign to the writable property named by the last path segment.',
    },
    maxLength: {
      type: 'integer',
      minimum: 1,
      description: 'Maximum length of long strings and lists in the result.',
    },
  },
} as const;

export const CALL_TOOL_DESCRIPTION =
  'Create, open, inspect and debug Persephone boards (HTML/JS mini-apps with a board-manifest.json, shown in the Persephone Boards panel), and inspect and control the live VS Code window of this workspace, through a tree of nodes. This is VS Code, not the Persephone app. ' +
  'Call with NO path first: it returns the overview of the areas. Then walk it with dotted paths and follow the hints. Every node answers `<path>.$help`. ' +
  'Examples: path "" (overview); path `guides["boards"]` (read a guide); path `a.b.method` with `args: []` (CALL a method, even one with no arguments); path `a.b.setting` with `value: 1` (assign). ' +
  'Put method arguments in `args` and assignments in `value`; a path may also hold literals, `a.b("x", 1)`. An unknown member returns the valid member list. ' +
  'Member lists are sent once per kind; after you lose context, call with no path again to reset that memory. ' +
  'Reads need no confirmation; method calls and assignments are confirmed by the user in VS Code and are refused in an untrusted workspace (Restricted Mode). ' +
  'To build a board read guides["boards"] and guides["boards-api"] first; for common jobs read guides["recipes"]; to see a board\'s layout read guides["vision"].';

export function callToolDefinition(): { name: string; title: string; description: string; inputSchema: typeof CALL_INPUT_SCHEMA } {
  return { name: CALL_TOOL_NAME, title: 'Call', description: CALL_TOOL_DESCRIPTION, inputSchema: CALL_INPUT_SCHEMA };
}
