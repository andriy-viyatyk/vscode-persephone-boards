// One job: the table of board templates (names, summaries, files) and token substitution. The files themselves
// live in `templates/<name>/` of the extension. Pure: no `vscode` import.

export const TEMPLATE_NAMES = ['basic', 'editor', 'view'] as const;
export type TemplateName = (typeof TEMPLATE_NAMES)[number];

/** Files every template shares: kept once in `templates/_shared/` and written into each new board unrendered. */
export const SHARED_DIRECTORY = '_shared';
export const SHARED_FILES = ['board-base.css'] as const;

export interface TemplateInfo {
  name: TemplateName;
  summary: string;
  files: string[];
}

export const TEMPLATES: Readonly<Record<TemplateName, TemplateInfo>> = {
  basic: {
    name: 'basic',
    summary: 'A tab board: heading, a counter saved with persephone.storage, and the theme. Opens as a tab, sidebar or panel view.',
    files: ['board-manifest.json', 'index.html', 'app.js'],
  },
  editor: {
    name: 'editor',
    summary: 'A content-host file editor board: a textarea bound to persephone.host (getContent, setContent, save). Use { fileMask } (default "*.example").',
    files: ['board-manifest.json', 'index.html', 'app.js'],
  },
  view: {
    name: 'view',
    summary: 'A narrow sidebar/panel view: a small saved checklist that adapts to the sidebar background.',
    files: ['board-manifest.json', 'index.html', 'app.js'],
  },
};

export function isTemplateName(value: string): value is TemplateName {
  return (TEMPLATE_NAMES as readonly string[]).includes(value);
}

export const DEFAULT_FILE_MASK = '*.example';

export interface TemplateTokens {
  name: string;
  fileMask?: string;
}

/** Replaces `{{name}}` and `{{fileMask}}`; throws when a token has no value or another `{{...}}` is present. */
export function renderTemplateText(text: string, tokens: TemplateTokens): string {
  return text.replace(/\{\{([^}]*)\}\}/g, (_match, key: string) => {
    const value = key === 'name' ? tokens.name : key === 'fileMask' ? tokens.fileMask : undefined;
    if (value === undefined) {
      throw new Error(`Template token {{${key}}} has no value.`);
    }
    return value;
  });
}
