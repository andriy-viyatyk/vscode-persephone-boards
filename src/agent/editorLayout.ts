// One job: editor-grid layouts for `vscode.setEditorLayout`: presets and validation of a custom
// `EditorGroupLayout`. Pure: no `vscode` import.

export interface EditorGroupLayout {
  /** 0 = groups side by side (horizontal), 1 = stacked (vertical). */
  orientation: 0 | 1;
  groups: EditorGroupLayoutGroup[];
}

export interface EditorGroupLayoutGroup {
  groups?: EditorGroupLayoutGroup[];
  size?: number;
}

export const MAX_LAYOUT_DEPTH = 3;
export const MAX_LAYOUT_LEAVES = 9;

export const LAYOUT_PRESETS: Readonly<Record<string, EditorGroupLayout>> = {
  single: { orientation: 0, groups: [{}] },
  'two-columns': { orientation: 0, groups: [{}, {}] },
  'three-columns': { orientation: 0, groups: [{}, {}, {}] },
  'two-rows': { orientation: 1, groups: [{}, {}] },
  grid: { orientation: 0, groups: [{ groups: [{}, {}] }, { groups: [{}, {}] }] },
};

const EXPECTED =
  'Expected a preset name (' +
  Object.keys(LAYOUT_PRESETS)
    .map((name) => `"${name}"`)
    .join(', ') +
  ') or { "orientation": 0 | 1, "groups": [{ "size"?: 0..1, "groups"?: [...] }] }, e.g. { "orientation": 0, "groups": [{}, {}] }.';

export function layoutLeafCount(groups: readonly EditorGroupLayoutGroup[]): number {
  return groups.reduce((sum, group) => sum + (group.groups && group.groups.length > 0 ? layoutLeafCount(group.groups) : 1), 0);
}

function checkGroups(value: unknown, depth: number, path: string): EditorGroupLayoutGroup[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`Invalid layout: ${path} must be a non-empty array. ${EXPECTED}`);
  }
  if (depth > MAX_LAYOUT_DEPTH) {
    throw new Error(`Invalid layout: nesting deeper than ${MAX_LAYOUT_DEPTH} levels at ${path}. ${EXPECTED}`);
  }
  return value.map((entry, index) => {
    const here = `${path}[${index}]`;
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
      throw new Error(`Invalid layout: ${here} must be an object. ${EXPECTED}`);
    }
    const { size, groups } = entry as { size?: unknown; groups?: unknown };
    const out: EditorGroupLayoutGroup = {};
    if (size !== undefined) {
      if (typeof size !== 'number' || !(size > 0 && size <= 1)) {
        throw new Error(`Invalid layout: ${here}.size must be a number above 0 and at most 1, got ${JSON.stringify(size)}. ${EXPECTED}`);
      }
      out.size = size;
    }
    if (groups !== undefined) {
      out.groups = checkGroups(groups, depth + 1, `${here}.groups`);
    }
    return out;
  });
}

export function validateLayout(value: unknown): EditorGroupLayout {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`Invalid layout: ${EXPECTED}`);
  }
  const { orientation, groups } = value as { orientation?: unknown; groups?: unknown };
  if (orientation !== 0 && orientation !== 1) {
    throw new Error(`Invalid layout: "orientation" must be 0 or 1, got ${JSON.stringify(orientation)}. ${EXPECTED}`);
  }
  const checked = checkGroups(groups, 1, 'groups');
  const leaves = layoutLeafCount(checked);
  if (leaves > MAX_LAYOUT_LEAVES) {
    throw new Error(`Invalid layout: ${leaves} editor groups; at most ${MAX_LAYOUT_LEAVES}. ${EXPECTED}`);
  }
  return { orientation, groups: checked };
}

/** A preset name or a custom layout object. */
export function resolveLayout(value: unknown): EditorGroupLayout {
  if (typeof value === 'string') {
    const preset = LAYOUT_PRESETS[value];
    if (!preset) {
      throw new Error(`Unknown layout preset ${JSON.stringify(value)}. ${EXPECTED}`);
    }
    return structuredClone(preset);
  }
  return validateLayout(value);
}
