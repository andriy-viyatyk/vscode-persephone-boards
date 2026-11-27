// The Board Settings page script (DOM only). The HTML shell is static; everything here arrives by message
// and is written with textContent, so a manifest cannot inject markup. Messages from the host are
// validated; a secret's value is never displayed, and the password field is never prefilled.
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
  error.textContent = details.error === undefined ? '' : `This board is invalid: ${details.error}`;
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
  return JSON.stringify([row.id, row.type, row.secret === true, row.options ?? null, row.label, row.description ?? null]);
}

function buildRow(initial: SettingRow): RowView {
  const root = make('div', 'row');
  const head = make('div', 'row-head');
  const controls = make('div', 'row-controls');
  const controlId = `setting-${initial.id}`;
  const descId = `${controlId}-desc`;
  const errorId = `${controlId}-error`;
  const label = make('label', 'row-label', initial.label);
  label.htmlFor = controlId;
  head.append(label);
  const status = make('span', 'muted');
  if (initial.secret) {
    head.append(status);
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

  let control: HTMLInputElement | HTMLSelectElement;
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

  let setButton: HTMLButtonElement | undefined;
  let clearButton: HTMLButtonElement | undefined;

  if (initial.type === 'boolean') {
    const checkbox = make('input');
    checkbox.type = 'checkbox';
    checkbox.addEventListener('change', () => {
      clearError();
      send({ type: 'setSetting', id: initial.id, value: checkbox.checked });
    });
    control = checkbox;
  } else if (initial.options && !initial.secret) {
    const select = make('select');
    select.addEventListener('change', () => {
      clearError();
      send({ type: 'setSetting', id: initial.id, value: initial.type === 'number' ? Number(select.value) : select.value });
    });
    control = select;
  } else if (initial.secret) {
    const password = make('input');
    password.type = 'password';
    password.autocomplete = 'new-password';
    password.addEventListener('input', () => {
      clearError();
      if (setButton) {
        setButton.disabled = password.value === '';
      }
    });
    control = password;
    setButton = make('button', undefined, 'Set');
    setButton.type = 'button';
    setButton.disabled = true;
    setButton.addEventListener('click', () => {
      if (password.value === '') {
        return;
      }
      lastButton = setButton;
      send({ type: 'setSetting', id: initial.id, value: password.value });
      password.value = '';
      setButton!.disabled = true;
    });
    clearButton = make('button', 'secondary', 'Clear');
    clearButton.type = 'button';
    clearButton.setAttribute('aria-label', `Clear ${initial.label}`);
    clearButton.addEventListener('click', () => {
      lastButton = clearButton;
      send({ type: 'resetSetting', id: initial.id });
    });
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
  } else {
    const input = make('input');
    input.type = 'text';
    input.addEventListener('input', clearError);
    input.addEventListener('change', () => {
      clearError();
      send({ type: 'setSetting', id: initial.id, value: input.value });
    });
    control = input;
  }
  control.id = controlId;
  const describedBy = [initial.description ? descId : '', errorId].filter(Boolean).join(' ');
  control.setAttribute('aria-describedby', describedBy);
  controls.append(control);
  if (setButton && clearButton) {
    controls.append(setButton, clearButton);
  }
  controls.append(resetButton);
  root.append(head, controls);
  if (initial.description) {
    root.append(description);
  }
  root.append(hint, errorLine);

  const update = (row: SettingRow): void => {
    const changed = row.value !== current.value || row.secretIsSet !== current.secretIsSet;
    current = row;
    if (changed && errorShown && !row.secret) {
      clearError();
    }
    const focused = document.activeElement === control;
    if (row.secret) {
      status.textContent = row.secretIsSet ? 'Set' : 'Not set';
      if (clearButton) {
        clearButton.disabled = row.secretIsSet !== true;
      }
      resetButton.disabled = row.secretIsSet !== true;
      return; // the password field is never filled from the host
    }
    resetButton.disabled = row.isDefault;
    hint.textContent = row.defaultText === undefined ? '' : `Default: ${row.defaultText}`;
    hint.hidden = row.defaultText === undefined;
    if (control instanceof HTMLSelectElement) {
      const values = [...(row.options ?? [])];
      if (!values.includes(row.value as string | number)) {
        values.unshift(row.value as string | number);
      }
      const wanted = values.map(String);
      if (JSON.stringify([...control.options].map((option) => option.value)) !== JSON.stringify(wanted)) {
        control.replaceChildren(...wanted.map((text) => new Option(text, text)));
      }
      control.value = String(row.value);
    } else if (control.type === 'checkbox') {
      control.checked = row.value === true;
    } else if (!errorShown && !(focused && control.value !== String(row.value))) {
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
  byId<HTMLButtonElement>('btn-reset-all').disabled = !rows.some((row) => (row.secret ? row.secretIsSet === true : !row.isDefault));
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
