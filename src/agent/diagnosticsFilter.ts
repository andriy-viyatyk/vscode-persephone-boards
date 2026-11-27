// One job: filter, order, cap and summarise diagnostics (Problems) as plain records. Pure: no `vscode` import
// (the `vscode` side is `vscode/diagnosticsPort.ts`).
import { optionalEnum, optionalInteger, optionalOptions, optionalString, requireOptions } from './argChecks';
import { truncateText } from './textSearch';

export type SeverityName = 'error' | 'warning' | 'information' | 'hint';
export const SEVERITIES: readonly SeverityName[] = ['error', 'warning', 'information', 'hint'];
const SEVERITY_RANK: Record<SeverityName, number> = { error: 0, warning: 1, information: 2, hint: 3 };

export const DEFAULT_QUERY_LIMIT = 50;
export const MAX_QUERY_LIMIT = 200;
export const MAX_FILE_LIMIT = 100;
export const MESSAGE_CHARS = 400;

export interface RelatedRecord {
  file: string;
  range: [number, number, number, number];
  message: string;
}

export interface ProblemRecord {
  severity: SeverityName;
  message: string;
  source?: string;
  code?: string | number;
  /** 0-based [startLine, startCharacter, endLine, endCharacter], like the VS Code API. */
  range: [number, number, number, number];
  tags?: string[];
  related?: RelatedRecord[];
}

export interface FileProblems {
  /** Workspace-relative path (or an absolute path / uri string outside the workspace). */
  file: string;
  /** Only for schemes other than `file`. */
  uri?: string;
  problems: ProblemRecord[];
}

export interface DiagnosticsQuery {
  severities: ReadonlySet<SeverityName>;
  allSeverities: boolean;
  file?: string;
  source?: string;
  code?: string;
  text?: string;
  limit: number;
}

const QUERY_KEYS = ['severity', 'file', 'source', 'text', 'code', 'limit'];
const QUERY_EXAMPLE = 'diagnostics.query({ severity: "error", file: "src/**/*.ts", limit: 20 })';

export function parseQuery(options: unknown): DiagnosticsQuery {
  const bag = optionalOptions(options, 'options', QUERY_EXAMPLE);
  requireOptions(bag, QUERY_KEYS, QUERY_EXAMPLE);
  let names: SeverityName[] = ['error', 'warning'];
  let allSeverities = false;
  const raw = bag.severity;
  if (raw === 'all') {
    names = [...SEVERITIES];
    allSeverities = true;
  } else if (Array.isArray(raw)) {
    names = raw.map((item) => optionalEnum<SeverityName>(item, 'severity', SEVERITIES, QUERY_EXAMPLE) ?? 'error');
    if (names.length === 0) {
      throw new Error(`"severity" must not be an empty array. Example: ${QUERY_EXAMPLE}`);
    }
  } else if (raw !== undefined && raw !== null) {
    names = [optionalEnum<SeverityName>(raw, 'severity', SEVERITIES, QUERY_EXAMPLE)!];
  }
  const query: DiagnosticsQuery = {
    severities: new Set(names),
    allSeverities,
    limit: Math.min(optionalInteger(bag.limit, 'limit', QUERY_EXAMPLE, { min: 1 }) ?? DEFAULT_QUERY_LIMIT, MAX_QUERY_LIMIT),
  };
  const file = optionalString(bag.file, 'file', QUERY_EXAMPLE);
  const source = optionalString(bag.source, 'source', QUERY_EXAMPLE);
  const code = bag.code === undefined || bag.code === null ? undefined : String(bag.code);
  const text = optionalString(bag.text, 'text', QUERY_EXAMPLE);
  if (file !== undefined) {
    query.file = file;
  }
  if (source !== undefined) {
    query.source = source;
  }
  if (code !== undefined) {
    query.code = code;
  }
  if (text !== undefined) {
    query.text = text;
  }
  return query;
}

/** A pattern with `*`, `**` or `?` is an anchored case-insensitive glob; anything else is a substring match. */
export function matchFile(file: string, pattern: string): boolean {
  const path = file.replace(/\\/g, '/').toLowerCase();
  const glob = pattern.replace(/\\/g, '/').toLowerCase();
  if (!/[*?]/.test(glob)) {
    return path.includes(glob);
  }
  let source = '';
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        if (glob[i + 2] === '/') {
          source += '(?:.*/)?';
          i += 2;
        } else {
          source += '.*';
          i += 1;
        }
      } else {
        source += '[^/]*';
      }
    } else if (ch === '?') {
      source += '[^/]';
    } else {
      source += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${source}$`).test(path);
}

function errorCount(problems: readonly ProblemRecord[]): number {
  return problems.filter((problem) => problem.severity === 'error').length;
}

export function compareProblems(a: ProblemRecord, b: ProblemRecord): number {
  return SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.range[0] - b.range[0] || a.range[1] - b.range[1];
}

function compareFiles(a: FileProblems, b: FileProblems): number {
  return errorCount(b.problems) - errorCount(a.problems) || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
}

export function shapeProblem(problem: ProblemRecord): ProblemRecord {
  return { ...problem, message: truncateText(problem.message, MESSAGE_CHARS) };
}

export interface QueryResult {
  total: number;
  shown: number;
  items: FileProblems[];
  omittedBySeverity?: number;
}

export function filterDiagnostics(files: readonly FileProblems[], query: DiagnosticsQuery): QueryResult {
  const source = query.source?.toLowerCase();
  const text = query.text?.toLowerCase();
  let omitted = 0;
  const matched: FileProblems[] = [];
  for (const file of files) {
    if (query.file !== undefined && !matchFile(file.file, query.file)) {
      continue;
    }
    const kept: ProblemRecord[] = [];
    for (const problem of file.problems) {
      if (source !== undefined && problem.source?.toLowerCase() !== source) {
        continue;
      }
      if (query.code !== undefined && String(problem.code) !== query.code) {
        continue;
      }
      if (text !== undefined && !problem.message.toLowerCase().includes(text)) {
        continue;
      }
      if (!query.severities.has(problem.severity)) {
        omitted++;
        continue;
      }
      kept.push(problem);
    }
    if (kept.length > 0) {
      matched.push({ ...file, problems: [...kept].sort(compareProblems) });
    }
  }
  matched.sort(compareFiles);
  const total = matched.reduce((sum, file) => sum + file.problems.length, 0);
  let budget = query.limit;
  const items: FileProblems[] = [];
  for (const file of matched) {
    if (budget <= 0) {
      break;
    }
    const problems = file.problems.slice(0, budget).map(shapeProblem);
    budget -= problems.length;
    items.push({ ...file, problems });
  }
  const result: QueryResult = { total, shown: items.reduce((sum, file) => sum + file.problems.length, 0), items };
  if (!query.allSeverities && omitted > 0) {
    result.omittedBySeverity = omitted;
  }
  return result;
}

export interface DiagnosticsSummary {
  errors: number;
  warnings: number;
  information: number;
  hints: number;
  files: number;
  filesWithErrors: number;
  topFiles: { file: string; errors: number; warnings: number }[];
}

export function summarizeDiagnostics(files: readonly FileProblems[], topLimit = 10): DiagnosticsSummary {
  const summary: DiagnosticsSummary = { errors: 0, warnings: 0, information: 0, hints: 0, files: 0, filesWithErrors: 0, topFiles: [] };
  const perFile: { file: string; errors: number; warnings: number }[] = [];
  for (const file of files) {
    if (file.problems.length === 0) {
      continue;
    }
    summary.files++;
    const counts = { errors: 0, warnings: 0 };
    for (const problem of file.problems) {
      if (problem.severity === 'error') {
        summary.errors++;
        counts.errors++;
      } else if (problem.severity === 'warning') {
        summary.warnings++;
        counts.warnings++;
      } else if (problem.severity === 'information') {
        summary.information++;
      } else {
        summary.hints++;
      }
    }
    if (counts.errors > 0) {
      summary.filesWithErrors++;
    }
    if (counts.errors > 0 || counts.warnings > 0) {
      perFile.push({ file: file.file, ...counts });
    }
  }
  perFile.sort((a, b) => b.errors - a.errors || b.warnings - a.warnings || (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  summary.topFiles = perFile.slice(0, topLimit);
  return summary;
}
