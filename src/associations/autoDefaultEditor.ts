// One job: run the automatic default-editor pass (US-061): plan from the registry, settings and ledger, then write the
// plan. Runs are serialized; a trigger during a run causes one rerun. Never throws from a pass.
import type { BoardEntry } from '../board/boardEntry';
import { planAutoDefaults } from './autoDefaultPlanner';
import { planPinRetargets } from './pinRetarget';
import type { AutoDefaultLedger } from './autoDefaultLedger';
import {
  addWorkbenchAssociation,
  effectiveWorkbenchAssociations,
  ownedAssociations,
  removeWorkbenchAssociation,
  retargetWorkbenchAssociation,
  scopedWorkbenchAssociations,
  type AssociationSettingsStore,
} from './editorAssociationsSettings';

/** A `vscode.Event<unknown>` shape, so tests need no VS Code. */
export type Trigger = (listener: () => void) => { dispose(): void };

export interface AutoDefaultEditorDeps {
  registry: { list(): readonly BoardEntry[] };
  store: AssociationSettingsStore;
  ledger: AutoDefaultLedger;
  trust: { isTrusted(): boolean };
  enabled(): boolean;
  workspaceKey(): string | undefined;
  exists(fsPath: string): Promise<boolean>;
  log: { info(message: string): void; warn(message: string): void };
  /** Registry changes, trust grant, the setting: each runs a pass. */
  triggers?: readonly Trigger[];
}

export class AutoDefaultEditor {
  private running: Promise<void> | undefined;
  private rerun = false;
  private disposed = false;
  private readonly subscriptions: { dispose(): void }[];
  private readonly said = new Set<string>();

  constructor(private readonly deps: AutoDefaultEditorDeps) {
    this.subscriptions = (deps.triggers ?? []).map((trigger) => trigger(() => void this.reconcile()));
  }

  /** Runs a pass; during a run, asks for one more and resolves after it. */
  reconcile(): Promise<void> {
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    this.running = this.loop().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  /** Resolves when no pass is running. */
  whenIdle(): Promise<void> {
    return this.running ?? Promise.resolve();
  }

  dispose(): void {
    this.disposed = true;
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
  }

  private async loop(): Promise<void> {
    do {
      this.rerun = false;
      try {
        await this.pass();
      } catch (error) {
        this.warnOnce(`pass failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    } while (this.rerun && !this.disposed);
  }

  private warnOnce(message: string): void {
    if (!this.said.has(message)) {
      this.said.add(message);
      this.deps.log.warn(`autoDefaultEditor: ${message}`);
    }
  }

  private async pass(): Promise<void> {
    const { store, ledger, log } = this.deps;
    if (this.disposed) {
      return;
    }
    const entries = this.deps.registry.list();
    const plan = await planAutoDefaults({
      entries,
      workbench: effectiveWorkbenchAssociations(store),
      ledger: ledger.snapshot(),
      trusted: this.deps.trust.isTrusted(),
      workspaceKey: this.deps.workspaceKey(),
      exists: (fsPath) => this.deps.exists(fsPath).catch(() => false),
      enabled: this.deps.enabled(),
    });
    for (const line of plan.log) {
      if (!this.said.has(line)) {
        this.said.add(line);
        log.info(`autoDefaultEditor: ${line}`);
      }
    }
    for (const item of plan.apply) {
      try {
        await addWorkbenchAssociation(store, { mask: item.mask, viewType: item.viewType });
        await ledger.set(item.mask, { by: 'auto', boardId: item.boardId, source: item.source, folder: item.folder, ...(item.workspace !== undefined ? { workspace: item.workspace } : {}) });
        log.info(`autoDefaultEditor: "${item.mask}" now opens with the board editor (${item.boardId}, ${item.viewType}).`);
      } catch (error) {
        this.warnOnce(`could not map ${item.mask}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const item of plan.retarget) {
      try {
        if (await retargetWorkbenchAssociation(store, { mask: item.mask, viewType: item.viewType, target: 'user' })) {
          log.info(`autoDefaultEditor: "${item.mask}" now opens with ${item.viewType} (board kind changed or an earlier build wrote the other editor).`);
        }
      } catch (error) {
        this.warnOnce(`could not retarget ${item.mask}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // Pinned masks are retargeted in the scope that holds the pin; they are not part of the automatic plan.
    if (this.deps.enabled()) {
      const pins = planPinRetargets({
        entries,
        owned: ownedAssociations(store),
        workbench: { user: scopedWorkbenchAssociations(store, 'user'), workspace: scopedWorkbenchAssociations(store, 'workspace') },
      });
      for (const item of pins) {
        try {
          if (await retargetWorkbenchAssociation(store, item)) {
            log.info(`autoDefaultEditor: pinned "${item.mask}" (${item.target}) now opens with ${item.viewType}.`);
          }
        } catch (error) {
          this.warnOnce(`could not retarget pinned ${item.mask}: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    }
    for (const item of plan.record) {
      try {
        await ledger.set(item.mask, item.entry);
      } catch (error) {
        this.warnOnce(`could not record ${item.mask}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    for (const mask of plan.cleanup) {
      try {
        await removeWorkbenchAssociation(store, { mask });
        await ledger.delete(mask);
        log.info(`autoDefaultEditor: removed the automatic default editor of "${mask}" (its board is gone or no longer lists it).`);
      } catch (error) {
        this.warnOnce(`could not clean up ${mask}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }
}
