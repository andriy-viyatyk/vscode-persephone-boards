// One job: the HTTP side of CDP: `/json/list`, `/json/version` and the `DevToolsActivePort` file Chromium writes.
// Host is always 127.0.0.1. No `vscode` import; `fetch` is injected.

export const CDP_HOST = '127.0.0.1';
export const DEFAULT_TARGETS_TIMEOUT_MS = 2000;

export interface CdpTarget {
  id: string;
  type: string;
  url: string;
  title: string;
  webSocketDebuggerUrl?: string;
}

export interface ActivePort {
  port: number;
  browserPath: string;
}

export interface FetchResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}
export type FetchFn = (url: string, init?: { signal?: AbortSignal }) => Promise<FetchResponseLike>;

/** Two lines: the port, then `/devtools/browser/<id>`. `undefined` when it is not (yet) a complete file. */
export function parseDevToolsActivePort(text: string): ActivePort | undefined {
  const lines = text.split(/\r?\n/).map((line) => line.trim());
  const [portLine, browserPath] = lines;
  if (portLine === undefined || browserPath === undefined || !/^\d+$/.test(portLine)) {
    return undefined;
  }
  const port = Number(portLine);
  if (port < 1 || port > 65535 || !browserPath.startsWith('/devtools/browser/') || browserPath.length <= '/devtools/browser/'.length) {
    return undefined;
  }
  return { port, browserPath };
}

export function browserWebSocketUrl(port: number, browserPath: string): string {
  return `ws://${CDP_HOST}:${port}${browserPath}`;
}

export async function listTargets(port: number, fetchFn: FetchFn = fetch as unknown as FetchFn, timeoutMs = DEFAULT_TARGETS_TIMEOUT_MS): Promise<CdpTarget[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(`http://${CDP_HOST}:${port}/json/list`, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`/json/list on port ${port} answered HTTP ${response.status}`);
    }
    const body = await response.json();
    if (!Array.isArray(body)) {
      throw new Error(`/json/list on port ${port} did not return a list`);
    }
    return body.map((item: Record<string, unknown>) => ({
      id: String(item.id ?? ''),
      type: String(item.type ?? ''),
      url: String(item.url ?? ''),
      title: String(item.title ?? ''),
      ...(typeof item.webSocketDebuggerUrl === 'string' ? { webSocketDebuggerUrl: item.webSocketDebuggerUrl } : {}),
    }));
  } finally {
    clearTimeout(timer);
  }
}

export function findWorkbenchPage(targets: readonly CdpTarget[]): CdpTarget | undefined {
  return targets.find((target) => target.type === 'page' && target.url.includes('workbench.html'));
}
