// One job: is `persephone-vscode` registered in the user-scope MCP servers of Claude Code? Reads `~/.claude.json`
// (or `$CLAUDE_CONFIG_DIR/.claude.json`) and looks only at the key names of its top-level `mcpServers`. Nothing else
// from the file leaves this function. A heuristic about Claude Code's own file format, so `unknown` is a first-class
// result. No `vscode` import.
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { MCP_SERVER_NAME } from './mcpSetupSnippets';

export interface ClaudeRegistration {
  state: 'registered' | 'notRegistered' | 'unknown';
  reason?: string;
}

export interface ClaudeRegistrationOptions {
  configPath?: string;
  maxBytes?: number;
}

const DEFAULT_MAX_BYTES = 20 * 1024 * 1024;

export function claudeConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const dir = env.CLAUDE_CONFIG_DIR;
  return path.join(dir !== undefined && dir !== '' ? dir : os.homedir(), '.claude.json');
}

export async function readClaudeCodeRegistration(options: ClaudeRegistrationOptions = {}): Promise<ClaudeRegistration> {
  const file = options.configPath ?? claudeConfigPath();
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  let text: string;
  try {
    const stat = await fs.promises.stat(file);
    if (stat.size > maxBytes) {
      return { state: 'unknown', reason: 'The Claude Code settings file is too large to check.' };
    }
    text = await fs.promises.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return { state: 'notRegistered' };
    }
    return { state: 'unknown', reason: 'The Claude Code settings file could not be read.' };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { state: 'unknown', reason: 'The Claude Code settings file is not valid JSON.' };
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return { state: 'unknown', reason: 'The Claude Code settings file has an unexpected shape.' };
  }
  const servers = (parsed as Record<string, unknown>).mcpServers;
  if (servers === undefined) {
    return { state: 'notRegistered' };
  }
  if (typeof servers !== 'object' || servers === null || Array.isArray(servers)) {
    return { state: 'unknown', reason: 'The Claude Code settings file has an unexpected shape.' };
  }
  return Object.keys(servers).includes(MCP_SERVER_NAME) ? { state: 'registered' } : { state: 'notRegistered' };
}
