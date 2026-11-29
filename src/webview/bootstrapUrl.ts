// One job: the URL of the running bootstrap script, captured while it is `document.currentScript`; the base for
// files that sit next to it in `dist/webview` (the lazily loaded rasterizer).
export const bootstrapUrl: string | undefined =
  typeof document === 'undefined' ? undefined : (document.currentScript as HTMLScriptElement | null)?.src || undefined;
