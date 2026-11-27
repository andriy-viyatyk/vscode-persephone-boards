// One job: the `diagnostics` node: the Problems panel as data (summary, filtered query, one file). Logic over
// `DiagnosticsPort`; the `vscode` implementation is `vscode/diagnosticsPort.ts`. Everything here is a read.
import type { AgentMember } from '../agentMember';
import type { IAiVisible } from '../aiVisionLoader';
import {
  filterDiagnostics,
  MAX_FILE_LIMIT,
  parseQuery,
  shapeProblem,
  summarizeDiagnostics,
  type FileProblems,
} from '../diagnosticsFilter';
import { requireString } from '../argChecks';

export interface DiagnosticsPort {
  /** Every file with diagnostics (empty lists left out). Synchronous and cheap. */
  all(): FileProblems[];
  /** The diagnostics of one file given as a workspace path, an absolute path or a uri string. */
  forFile(ref: string): FileProblems;
}

export interface DiagnosticsNodeDeps {
  port: DiagnosticsPort;
  now?: () => Date;
}

const NOTE = 'Empty means none reported, not none exist: language servers often report only for open files, and a build task with a problem matcher reports when it runs.';

const HELP = [
  'The Problems panel (errors, warnings, information, hints) as data. Every member is a read: no confirmation. Coordinates are 0-based like the VS Code API and the commands node ($range); editors display line + 1.',
  '- diagnostics.summary: { errors, warnings, information, hints, files, filesWithErrors, topFiles: [{ file, errors, warnings }] (10), generatedAt, note }.',
  '- diagnostics.query({ severity?, file?, source?, text?, code?, limit? }): matching problems grouped by file. severity: "error" | "warning" | "information" | "hint", an array of them, or "all"; the default is ["error", "warning"] and the result says how many problems that left out (omittedBySeverity). file: a substring of the path or a glob (*, **, ?). source: equals (typescript, eslint). code: equals. text: substring of the message. limit: 50 by default, max 200.',
  '  Result: { total, shown, items: [{ file, uri?, problems: [{ severity, message, source?, code?, range: [startLine, startChar, endLine, endChar], tags?, related? }] }], omittedBySeverity?, generatedAt, note }. Files with most errors first; unknown option keys are an error.',
  '- diagnostics["src/a.ts"]: every problem (all severities, up to 100) of one file. The key is a workspace-relative path (<folderName>/src/a.ts with several folders), an absolute path or a uri string. A file without problems answers an empty list, not an error.',
  'Examples: diagnostics.summary; diagnostics.query({ severity: "error" }); diagnostics["src/extension.ts"].',
  'To act on a problem: editors.open(file) and commands.execute with its range, or tasks.run of a build task whose problem matcher reports here, then query again.',
  NOTE,
].join('\n');

export interface DiagnosticsNode extends IAiVisible {
  readonly summary: Record<string, unknown>;
  query(options?: unknown): Record<string, unknown>;
}

export function createDiagnosticsNode(deps: DiagnosticsNodeDeps): DiagnosticsNode {
  const { port } = deps;
  const now = deps.now ?? (() => new Date());

  const members: AgentMember[] = [
    { name: 'summary', kind: 'property', summary: 'Counts per severity and the files with most errors.' },
    {
      name: 'query',
      kind: 'method',
      readOnly: true,
      signature: 'query(options?: { severity?, file?, source?, text?, code?, limit? })',
      summary: 'Problems matching filters (errors and warnings by default, 50 by default, max 200).',
    },
  ];

  function file(ref: string): Record<string, unknown> {
    const found = port.forFile(requireString(ref, 'file', 'diagnostics["src/a.ts"]'));
    const sorted = filterDiagnostics([found], parseQuery({ severity: 'all', limit: MAX_FILE_LIMIT }));
    const out: Record<string, unknown> = { file: found.file };
    if (found.uri !== undefined) {
      out.uri = found.uri;
    }
    out.total = found.problems.length;
    out.items = (sorted.items[0]?.problems ?? []).map(shapeProblem);
    out.note = found.problems.length === 0 ? NOTE : found.problems.length > MAX_FILE_LIMIT ? `Showing ${MAX_FILE_LIMIT} of ${found.problems.length}.` : undefined;
    if (out.note === undefined) {
      delete out.note;
    }
    return out;
  }

  return {
    aiVision: {
      kind: 'Diagnostics',
      summary: 'Errors and warnings (the Problems panel).',
      members,
      help: HELP,
      summarize: () => {
        const { errors, warnings, information, hints, files, filesWithErrors } = summarizeDiagnostics(port.all());
        return { errors, warnings, information, hints, files, filesWithErrors };
      },
      index: (key) => (typeof key === 'string' ? file(key) : undefined),
    },

    get summary() {
      return { ...summarizeDiagnostics(port.all()), generatedAt: now().toISOString(), note: NOTE };
    },

    query(options?: unknown) {
      const result = filterDiagnostics(port.all(), parseQuery(options));
      return { ...result, generatedAt: now().toISOString(), note: NOTE };
    },
  };
}
