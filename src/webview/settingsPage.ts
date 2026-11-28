// The Board Settings page script (DOM only). The HTML shell is static; everything here arrives by message
// and is written with textContent, so a manifest cannot inject markup. Messages from the host are
// validated.
import { parseHostMessage, type DetailsState, type PageCommand, type PageState, type PermissionsSection, type SettingRow } from '../settingsPage/pageProtocol';

interface VsCodeApi {
  postMessage(message: unknown): void;
}
declare function acquireVsCodeApi(): VsCodeApi;

const vscodeApi = acquireVsCodeApi();

function send(command: PageCommand): void {
  vscodeApi.postMessage(command);
}

function byId<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) {
    throw new Error(`settings page shell is missing #${id}`);
  }
  return found as T;
}

function make<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) {
    element.className = className;
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

// ---- Details ----------------------------------------------------------------------------------------

function renderDetails(details: DetailsState): void {
  byId('board-title').textContent = details.name;
  const list = byId('details-list');
  list.replaceChildren();
  const add = (term: string, value: string | undefined): void => {
    if (value === undefined || value === '') {
      return;
    }
    list.append(make('dt', undefined, term), make('dd', undefined, value));
  };
  add('Name', details.name);
  add('Id', details.id);
  add('Version', details.version);
  add('Author', details.author);
  add('Description', details.description);
  add('Repository', details.repository);
  add('Source', details.sourceText);
  add('Folder', details.folder);
  add('File masks', details.fileMasks.join(', '));
  const error = byId('details-error');
  error.hidden = details.error === undefined;
  error.textContent = details.error === undefined ? '' : `This board cannot be used: ${details.error}`;
  const issues = byId('details-issue-list');
  issues.replaceChildren(...details.issues.map((issue) => make('li', undefined, issue)));
  byId('details-issues').hidden = details.issues.length === 0;
}

// ---- Settings rows (updated in place so a refresh never replaces the control being edited) ----------

interface RowView {
  root: HTMLElement;
  signature: string;
  update(row: SettingRow): void;
  showError(message: string): void;
}

function signatureOf(row: SettingRow): string {
  return JSON.stringify([row.id, row.type, row.format ?? null, row.options ?? null, row.label, row.description ?? null]);
}

function splitTokens(value: string): string[] {
  return value
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token !== '');
}

type RowControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLFieldSetElement;

function buildRow(initial: SettingRow): RowView {
  const root = make('div', 'row');
  const head = make('div', 'row-head');
  const controls = make('div', 'row-controls');
  const controlId = `setting-${initial.id}`;
  const descId = `${controlId}-desc`;
  const errorId = `${controlId}-error`;
  const isMultiselect = initial.type === 'string' && initial.format === 'multiselect';
  // A fieldset is not labelable: a multiselect row is labelled by the legend inside it (see below).
  if (!isMultiselect) {
    const label = make('label', 'row-label', initial.label);
    label.htmlFor = controlId;
    head.append(label);
  }
  const description = make('p', 'row-desc', initial.description ?? '');
  description.id = descId;
  const hint = make('p', 'row-hint');
  const errorLine = make('p', 'row-error');
  errorLine.id = errorId;
  errorLine.setAttribute('role', 'alert');
  const resetButton = make('button', 'secondary', 'Reset');
  resetButton.type = 'button';
  resetButton.setAttribute('aria-label', `Reset ${initial.label} to default`);
  resetButton.addEventListener('click', () => {
    lastButton = resetButton;
    send({ type: 'resetSetting', id: initial.id });
  });

  let control: RowControl;
  let current = initial;
  let errorShown = false;
  const clearError = (): void => {
    errorShown = false;
    errorLine.textContent = '';
  };
  const showLocalError = (message: string): void => {
    errorShown = true;
    errorLine.textContent = message;
  };
  let browseButton: HTMLButtonElement | undefined;
  const checkboxes = new Map<string, HTMLInputElement>();

  if (initial.type === 'boolean') {
    const checkbox = make('input');
    checkbox.type = 'checkbox';
    checkbox.addEventListener('change', () => {
      clearError();
      send({ type: 'setSetting', id: initial.id, value: checkbox.checked });
    });
    control = checkbox;
  } else if (initial.type === 'enum') {
    const select = make('select');
    select.addEventListener('change', () => {
      clearError();
      send({ type: 'setSetting', id: initial.id, value: select.value });
    });
    control = select;
  } else if (isMultiselect) {
    const fieldset = make('fieldset', 'row-multiselect');
    fieldset.append(make('legend', 'row-label', initial.label));
    const send_ = (): void => {
      clearError();
      const known = (initial.options ?? []).map((option) => option.value);
      const selected = known.filter((value) => checkboxes.get(value)?.checked === true);
      // Unknown stored tokens stay, after the known selection in manifest option order.
      const unknown = splitTokens(String(current.value)).filter((token) => !known.includes(token));
      send({ type: 'setSetting', id: initial.id, value: [...selected, ...unknown].join(',') });
    };
    (initial.options ?? []).forEach((option, index) => {
      const item = make('label', 'row-option');
      const box = make('input');
      box.type = 'checkbox';
      box.id = `${controlId}-opt-${index}`;
      box.addEventListener('change', send_);
      checkboxes.set(option.value, box);
      item.append(box, make('span', undefined, option.label ?? option.value));
      fieldset.append(item);
    });
    control = fieldset;
  } else if (initial.type === 'number') {
    const input = make('input');
    input.type = 'number';
    input.step = 'any';
    input.addEventListener('input', clearError);
    input.addEventListener('change', () => {
      const parsed = Number(input.value);
      if (input.value.trim() === '' || !Number.isFinite(parsed)) {
        showLocalError('Enter a number');
        return;
      }
      clearError();
      send({ type: 'setSetting', id: initial.id, value: parsed });
    });
    control = input;
  } else if (initial.format === 'multiline') {
    const area = make('textarea', 'row-multiline');
    area.rows = 4;
    area.addEventListener('input', clearError);
    // `change` fires on blur, so typing is not interrupted by a refresh.
    area.addEventListener('change', () => {
      clearError();
      send({ type: 'setSetting', id: initial.id, value: area.value });
    });
    control = area;
  } else {
    const input = make('input');
    input.type = 'text';
    input.addEventListener('input', clearError);
    input.addEventListener('change', () => {
      clearError();
      send({ type: 'setSetting', id: initial.id, value: input.value });
    });
    control = input;
    if (initial.format === 'folderPath') {
      browseButton = make('button', 'secondary', 'Browse...');
      browseButton.type = 'button';
      browseButton.setAttribute('aria-label', `Choose a folder for ${initial.label}`);
      const button = browseButton;
      button.addEventListener('click', () => {
        lastButton = button;
        send({ type: 'pickFolder', id: initial.id });
      });
    }
  }
  control.id = controlId;
  const describedBy = [initial.description ? descId : '', errorId].filter(Boolean).join(' ');
  control.setAttribute('aria-describedby', describedBy);
  controls.append(control);
  if (browseButton) {
    controls.append(browseButton);
  }
  controls.append(resetButton);
  root.append(head, controls);
  if (initial.description) {
    root.append(description);
  }
  root.append(hint, errorLine);

  const update = (row: SettingRow): void => {
    const changed = row.value !== current.value;
    current = row;
    if (changed && errorShown) {
      clearError();
    }
    const focused = document.activeElement === control;
    resetButton.disabled = row.isDefault;
    hint.textContent = row.defaultText === undefined || row.defaultText === '' ? '' : `Default: ${row.defaultText}`;
    hint.hidden = hint.textContent === '';
    if (control instanceof HTMLSelectElement) {
      const values = (row.options ?? []).map((option) => option.value);
      if (!values.includes(String(row.value))) {
        values.unshift(String(row.value));
      }
      if (JSON.stringify([...control.options].map((option) => option.value)) !== JSON.stringify(values)) {
        control.replaceChildren(...values.map((text) => new Option(text, text)));
      }
      control.value = String(row.value);
    } else if (control instanceof HTMLFieldSetElement) {
      const selected = new Set(splitTokens(String(row.value)));
      for (const [value, box] of checkboxes) {
        box.checked = selected.has(value);
      }
    } else if (control instanceof HTMLInputElement && control.type === 'checkbox') {
      control.checked = row.value === true;
    } else if (!(control instanceof HTMLFieldSetElement) && !errorShown && !(focused && control.value !== String(row.value))) {
      control.value = String(row.value);
    }
  };
  update(initial);
  return { root, signature: signatureOf(initial), update, showError: (message) => showLocalError(message) };
}

const rowViews = new Map<string, RowView>();

function renderSettings(rows: SettingRow[]): void {
  const container = byId('settings-rows');
  const sameShape = rows.length === rowViews.size && rows.every((row) => rowViews.get(row.id)?.signature === signatureOf(row));
  if (!sameShape) {
    rowViews.clear();
    container.replaceChildren();
    for (const row of rows) {
      const view = buildRow(row);
      rowViews.set(row.id, view);
      container.append(view.root);
    }
  }
  for (const row of rows) {
    rowViews.get(row.id)?.update(row);
  }
  byId('settings-empty').hidden = rows.length > 0;
  // A board without settings has nothing to reset: hide the button rather than show it disabled.
  byId<HTMLButtonElement>('btn-reset-all').hidden = rows.length === 0;
  byId<HTMLButtonElement>('btn-reset-all').disabled = !rows.some((row) => !row.isDefault);
}

// ---- Permissions ------------------------------------------------------------------------------------

function renderPermissions(permissions: PermissionsSection): void {
  byId('permissions-list').replaceChildren(...permissions.requested.map((line) => make('li', undefined, line)));
  byId('permissions-state').textContent = permissions.stateText;
  byId<HTMLButtonElement>('btn-revoke').disabled = !permissions.canRevoke;
  byId<HTMLButtonElement>('btn-ask-again').disabled = !permissions.canAskAgain;
  byId<HTMLButtonElement>('btn-trust').hidden = !permissions.canManageTrust;
}

// ---- State ------------------------------------------------------------------------------------------

let lastButton: HTMLButtonElement | undefined;
const HEADING_OF_BUTTON: Record<string, string> = {
  'btn-revoke': 'permissions-heading',
  'btn-ask-again': 'permissions-heading',
  'btn-trust': 'permissions-heading',
  'btn-reset-all': 'settings-heading',
};

/** A used button that became disabled would drop focus to the body: move it to the section heading. */
function restoreFocus(): void {
  const button = lastButton;
  lastButton = undefined;
  if (!button || !button.disabled) {
    return;
  }
  const headingId = HEADING_OF_BUTTON[button.id] ?? (button.closest('#settings-rows') ? 'settings-heading' : 'board-title');
  document.getElementById(headingId)?.focus();
}

function applyState(state: PageState): void {
  const missing = byId('missing');
  const content = byId('content');
  missing.hidden = state.kind !== 'missing';
  content.hidden = state.kind === 'missing';
  if (state.kind === 'missing') {
    return;
  }
  renderDetails(state.details);
  const hasSections = state.sections !== undefined;
  byId('invalid-note').hidden = hasSections;
  byId('settings-section').hidden = !hasSections;
  byId('permissions-section').hidden = !hasSections;
  if (state.sections) {
    renderSettings(state.sections.settings);
    renderPermissions(state.sections.permissions);
  }
  restoreFocus();
}

function showPageMessage(message: string): void {
  const element = byId('page-message');
  element.textContent = message;
  element.hidden = message === '';
}

window.addEventListener('message', (event: MessageEvent) => {
  const message = parseHostMessage(event.data);
  if (!message) {
    return;
  }
  if (message.type === 'state') {
    showPageMessage('');
    applyState(message.state);
  } else if (message.type === 'settingError') {
    rowViews.get(message.id)?.showError(message.message);
  } else {
    showPageMessage(message.message);
  }
});

function wireButton(id: string, command: PageCommand): void {
  const button = byId<HTMLButtonElement>(id);
  button.addEventListener('click', () => {
    lastButton = button;
    send(command);
  });
}

wireButton('btn-reveal', { type: 'revealFolder' });
wireButton('btn-manifest', { type: 'openManifest' });
wireButton('btn-reset-all', { type: 'resetAllSettings' });
wireButton('btn-revoke', { type: 'revokePermissions' });
wireButton('btn-ask-again', { type: 'askAgain' });
wireButton('btn-trust', { type: 'manageTrust' });

send({ type: 'ready' });
