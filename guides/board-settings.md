# Board settings

A board can declare settings that you edit on the Board Settings page, without any permission. Declare them in the
manifest (settings need `author` and `name`):

```json
"settings": [
  { "id": "lines", "type": "enum", "default": "12", "options": ["6", "12", "24"], "label": "Ticker lines",
    "description": "How many lines the script prints." },
  { "id": "verbose", "type": "boolean", "default": false },
  { "id": "repo", "type": "string", "default": "microsoft/vscode", "format": "folderPath" }
]
```

| Field | Meaning |
|---|---|
| `id` | Required. Letters, digits, `.`, `_`, `-`; 1-64 characters; starts with a letter or digit |
| `type` | Required: `boolean`, `string`, `number` or `enum` |
| `default` | Required, of that type (an `enum` default is one of its options). A `number` must be finite; a string at most 4096 characters |
| `label` | Shown on the page; falls back to the `id` |
| `description` | Optional help text |
| `options` | `enum` (strings) and `multiselect` only; shown as a dropdown or a checklist. On other types it is ignored with a warning |
| `format` | Optional: `folderPath`, `multiline` (needs `minBridgeVersion` 1.42.0) or `multiselect` (a `string`; the value is the selected ids joined by `,`; 1.43.0) |

A `secret` setting does not exist: keep secrets with `persephone.var`. Rules: at most 50 settings and 100 options per setting.
An invalid entry is dropped with a warning in the manifest issues; the board still loads. Values are kept per board and user, not
in the manifest. A setting you never changed follows the declared default, so a new default reaches you.

A board reads its settings; only you change them, on the Board Settings page:

| Member | Meaning |
|---|---|
| `await persephone.settings.get(id)` | The current value (an `enum` is a string; parse numbers in the board) |
| `persephone.settings.onChange(cb)` | `cb({ id, value })` once per changed id; no replay; returns an unsubscribe function |

```js
const lines = Number(await persephone.settings.get('lines')) || 12;
persephone.settings.onChange(({ id, value }) => { if (id === 'lines') update(Number(value)); });
```

**Board Settings page.** It shows the board's details, a form for its settings, and its permissions with **Revoke** and
**Ask again**. Open it with **Board Settings...** on a board's context menu in the Boards view, in a slot view's title menu, or
from the palette. A board cannot open it: its text says "Change this on the Board Settings page". **Revoke** reloads an open
board without the permission; **Ask again** prompts again, also after a deny. In Restricted Mode the permission buttons are
disabled.

---

[Back to the README](../README.md)
