// Pure: the fixed view slots and where a board goes. No vscode import.
export type SlotArea = 'sidebar' | 'panel';
export type SlotId = 'sidebar1' | 'sidebar2' | 'sidebar3' | 'panel1' | 'panel2';

export interface SlotDefinition {
  id: SlotId;
  area: SlotArea;
  viewId: string;
  contextKey: string;
  /** Shown in pickers, e.g. "Sidebar 2". */
  label: string;
}

function slot(id: SlotId, area: SlotArea, number: number): SlotDefinition {
  return {
    id,
    area,
    viewId: `persephoneBoards.${area}Slot${number}`,
    contextKey: `persephoneBoards.slot.${id}.filled`,
    label: `${area === 'sidebar' ? 'Sidebar' : 'Panel'} ${number}`,
  };
}

export const SLOTS: readonly SlotDefinition[] = [
  slot('sidebar1', 'sidebar', 1),
  slot('sidebar2', 'sidebar', 2),
  slot('sidebar3', 'sidebar', 3),
  slot('panel1', 'panel', 1),
  slot('panel2', 'panel', 2),
];

/** The commands that clear one slot (title menu of its view). */
export function removeCommandOf(slotDefinition: SlotDefinition): string {
  return `persephoneBoards.removeFrom${slotDefinition.area === 'sidebar' ? 'Sidebar' : 'Panel'}Slot${slotDefinition.viewId.slice(-1)}`;
}

export function slotsOf(area: SlotArea): readonly SlotDefinition[] {
  return SLOTS.filter((candidate) => candidate.area === area);
}

/** Slot id -> board key, for the slots that have a board. */
export type SlotAssignments = Readonly<Partial<Record<SlotId, string>>>;

export function findSlotOfBoard(assignments: SlotAssignments, boardKey: string, area?: SlotArea): SlotDefinition | undefined {
  return SLOTS.find((candidate) => (area === undefined || candidate.area === area) && assignments[candidate.id] === boardKey);
}

export type SlotPlacement =
  | { kind: 'already'; slot: SlotDefinition }
  | { kind: 'free'; slot: SlotDefinition }
  | { kind: 'full'; slots: readonly SlotDefinition[] };

/** A board already in an area is revealed; else the first free slot of the area; else the area is full. */
export function planPlacement(area: SlotArea, assignments: SlotAssignments, boardKey: string): SlotPlacement {
  const existing = findSlotOfBoard(assignments, boardKey, area);
  if (existing) {
    return { kind: 'already', slot: existing };
  }
  const slots = slotsOf(area);
  const free = slots.find((candidate) => assignments[candidate.id] === undefined);
  return free ? { kind: 'free', slot: free } : { kind: 'full', slots };
}
