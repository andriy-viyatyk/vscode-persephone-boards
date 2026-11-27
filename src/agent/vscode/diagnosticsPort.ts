// One job: `DiagnosticsPort` over `vscode.languages.getDiagnostics`. Shapes diagnostics into plain records with
// workspace-relative paths. It never builds a `Uri` from agent input: a file argument is matched against the
// resources that have diagnostics.
import * as vscode from 'vscode';
import type { FileProblems, ProblemRecord, SeverityName } from '../diagnosticsFilter';
import type { DiagnosticsPort } from '../nodes/diagnosticsNode';
import { findResource, toWorkspacePath, type ResourceId } from '../targetInput';
import { resourceIdOf, workspacePathOf } from './targetResolver';
import { createWorkspaceRootsProvider } from '../../fs/workspaceRoots';

const SEVERITY: Record<number, SeverityName> = {
  [vscode.DiagnosticSeverity.Error]: 'error',
  [vscode.DiagnosticSeverity.Warning]: 'warning',
  [vscode.DiagnosticSeverity.Information]: 'information',
  [vscode.DiagnosticSeverity.Hint]: 'hint',
};

function rangeOf(range: vscode.Range): [number, number, number, number] {
  return [range.start.line, range.start.character, range.end.line, range.end.character];
}

function displayOf(uri: vscode.Uri): string {
  return workspacePathOf(uri) ?? (uri.scheme === 'file' ? uri.fsPath : uri.toString());
}

function problemOf(diagnostic: vscode.Diagnostic): ProblemRecord {
  const problem: ProblemRecord = {
    severity: SEVERITY[diagnostic.severity] ?? 'error',
    message: diagnostic.message,
    range: rangeOf(diagnostic.range),
  };
  if (diagnostic.source) {
    problem.source = diagnostic.source;
  }
  if (diagnostic.code !== undefined) {
    problem.code = typeof diagnostic.code === 'object' ? diagnostic.code.value : diagnostic.code;
  }
  if (diagnostic.tags && diagnostic.tags.length > 0) {
    problem.tags = diagnostic.tags.map((tag) => (tag === vscode.DiagnosticTag.Unnecessary ? 'unnecessary' : 'deprecated'));
  }
  if (diagnostic.relatedInformation && diagnostic.relatedInformation.length > 0) {
    problem.related = diagnostic.relatedInformation.slice(0, 3).map((info) => ({
      file: displayOf(info.location.uri),
      range: rangeOf(info.location.range),
      message: info.message,
    }));
  }
  return problem;
}

interface Entry {
  id: ResourceId;
  record: FileProblems;
}

function entries(): Entry[] {
  const out: Entry[] = [];
  for (const [uri, diagnostics] of vscode.languages.getDiagnostics()) {
    if (diagnostics.length === 0) {
      continue;
    }
    const record: FileProblems = { file: displayOf(uri), problems: diagnostics.map(problemOf) };
    if (uri.scheme !== 'file') {
      record.uri = uri.toString();
    }
    out.push({ id: resourceIdOf(uri), record });
  }
  return out;
}

export function createVsCodeDiagnosticsPort(): DiagnosticsPort {
  const roots = createWorkspaceRootsProvider();
  return {
    all: () => entries().map((entry) => entry.record),
    forFile: (ref) => {
      const all = entries();
      const direct = findResource(ref, all.map((entry) => ({ ...entry.id, record: entry.record })), process.platform);
      if (direct) {
        return direct.record;
      }
      const normalized = toWorkspacePath(ref.trim().replace(/\\/g, '/'), roots.workspaceRoots(), process.platform);
      const viaWorkspace = findResource(normalized, all.map((entry) => ({ ...entry.id, record: entry.record })), process.platform);
      return viaWorkspace ? viaWorkspace.record : { file: normalized, problems: [] };
    },
  };
}
