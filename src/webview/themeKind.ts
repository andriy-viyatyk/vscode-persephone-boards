import type { ThemeKind } from '../bridge/protocol';

/** Theme kind from `<body>` class names. HC-light carries both `vscode-high-contrast` and `vscode-high-contrast-light`, so test it first. */
export function themeKindFromClasses(classNames: string): ThemeKind | undefined {
  const classes = new Set(classNames.split(/\s+/));
  if (classes.has('vscode-high-contrast-light')) {
    return 'high-contrast-light';
  }
  if (classes.has('vscode-high-contrast')) {
    return 'high-contrast';
  }
  if (classes.has('vscode-light')) {
    return 'light';
  }
  if (classes.has('vscode-dark')) {
    return 'dark';
  }
  return undefined;
}
