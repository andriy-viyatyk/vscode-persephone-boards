// One job: turn a board entry, its settings and its permission state into the plain-data page state.
// No HTML in the output; board-sourced text stays plain text. No `vscode` import.
import type { BoardEntry } from '../board/boardEntry';
import { describeRequest } from '../board/boardPermissions';
import type { EffectiveGrant } from '../permissions/effectiveGrant';
import type { ListedGrant } from '../permissions/grantStore';
import type { SettingItem } from '../settings/boardSettingsService';
import type { DetailsState, PageState, PermissionsSection, SettingRow } from './pageProtocol';

/** Same labels as the Boards tree groups (`GROUP_LABELS` in `views/boardTreeModel.ts`). */
const SOURCE_LABELS: Record<BoardEntry['source'], string> = { workspace: 'Workspace', folders: 'All Workspaces', global: 'User' };

export interface PageStateInput {
  entry: BoardEntry;
  settings: SettingItem[];
  grant: EffectiveGrant;
  /** The stored grant of this board place, if any. */
  record?: Pick<ListedGrant, 'grantedAt'>;
  workspaceTrusted: boolean;
}

function buildDetails(entry: BoardEntry, workspaceTrusted: boolean): DetailsState {
  const manifest = entry.manifest?.manifest;
  const restricted = entry.source === 'workspace' && !workspaceTrusted;
  const details: DetailsState = {
    name: entry.name,
    id: entry.id,
    sourceText: restricted ? `${SOURCE_LABELS[entry.source]} (this workspace is not trusted)` : SOURCE_LABELS[entry.source],
    folder: entry.folder.fsPath,
    fileMasks: [...(manifest?.fileMasks ?? [])],
    // An incompatible board is shown like an invalid one: details, the reason, no sections.
    status: entry.status === 'ok' && !entry.incompatible ? 'ok' : 'invalid',
    issues: entry.issues.map((issue) => {
      const text = issue.field ? `${issue.field}: ${issue.message}` : issue.message;
      return issue.level === 'error' ? `Error: ${text}` : text;
    }),
  };
  if (manifest?.version) {
    details.version = manifest.version;
  }
  if (manifest?.author) {
    details.author = manifest.author;
  }
  if (manifest?.description) {
    details.description = manifest.description;
  }
  if (manifest?.repository) {
    details.repository = manifest.repository;
  }
  if (entry.error ?? entry.incompatible) {
    details.error = entry.error ?? entry.incompatible;
  }
  return details;
}

function buildRow(item: SettingItem): SettingRow {
  const { declaration } = item;
  const row: SettingRow = {
    id: declaration.id,
    label: declaration.label,
    type: declaration.type,
    value: item.value,
    isDefault: item.isDefault,
    defaultText: String(declaration.default),
  };
  if (declaration.format) {
    row.format = declaration.format;
  }
  if (declaration.description) {
    row.description = declaration.description;
  }
  if (declaration.options) {
    row.options = declaration.options.map((option) => ({ ...option }));
  }
  return row;
}

function buildPermissions(grant: EffectiveGrant, record: PageStateInput['record']): PermissionsSection {
  const stale = record !== undefined && grant.state !== 'granted';
  const date = record?.grantedAt.slice(0, 10);
  const base = {
    requested: describeRequest(grant.request),
    state: grant.state,
    stale,
    canManageTrust: false,
    ...(record ? { grantedAt: record.grantedAt } : {}),
  };
  switch (grant.state) {
    case 'none':
      return { ...base, stateText: 'This board asks for no permissions.', canRevoke: false, canAskAgain: false };
    case 'granted':
      return { ...base, stateText: date ? `Granted on ${date}.` : 'Granted.', canRevoke: true, canAskAgain: false };
    case 'ungranted':
      return {
        ...base,
        stateText: stale
          ? "Asks for the permissions above. Not granted yet. The board's request changed since you granted it."
          : 'Asks for the permissions above. Not granted yet.',
        canRevoke: stale,
        canAskAgain: true,
      };
    case 'denied':
      return { ...base, stateText: 'Denied for this session.', canRevoke: false, canAskAgain: true };
    case 'restricted':
      return {
        ...base,
        stateText: 'This workspace is not trusted (Restricted Mode): extra permissions are unavailable.',
        canRevoke: false,
        canAskAgain: false,
        canManageTrust: true,
      };
  }
}

export function buildPageState(input: PageStateInput): PageState {
  const details = buildDetails(input.entry, input.workspaceTrusted);
  if (input.entry.status !== 'ok' || input.entry.incompatible) {
    return { kind: 'board', details };
  }
  return {
    kind: 'board',
    details,
    sections: { settings: input.settings.map(buildRow), permissions: buildPermissions(input.grant, input.record) },
  };
}
