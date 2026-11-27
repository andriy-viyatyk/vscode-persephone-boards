import type {
  AssociationSection,
  AssociationSettingsStore,
  AssociationTarget,
  ScopedValues,
} from '../../associations/editorAssociationsSettings';

export class FakeStore implements AssociationSettingsStore {
  values: Record<AssociationSection, ScopedValues> = { workbench: {}, persephoneBoards: {} };
  writes: { section: AssociationSection; target: AssociationTarget; value: unknown }[] = [];
  failOn?: AssociationSection;
  workspace = false;

  inspect(section: AssociationSection): ScopedValues {
    return structuredClone(this.values[section]);
  }

  update(section: AssociationSection, target: AssociationTarget, value: Record<string, string> | undefined): Promise<void> {
    if (this.failOn === section) {
      return Promise.reject(new Error(`write to ${section} failed`));
    }
    this.writes.push({ section, target, value });
    this.values[section][target] = value;
    return Promise.resolve();
  }

  hasWorkspace(): boolean {
    return this.workspace;
  }
}
