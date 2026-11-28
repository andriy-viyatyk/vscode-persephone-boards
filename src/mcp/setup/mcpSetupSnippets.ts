// One job: the config text that connects an agent to the bridge: the Claude Code command, the Codex config.toml snippet and
// the `.mcp.json` entry. Pure, no `vscode` import. All three share one `args` array.
import type { Runtime } from './runtimeDetection';

export const MCP_SERVER_NAME = 'persephone-vscode';

export interface SnippetInput {
  runtime: Runtime;
  bridgePath: string;
}

const UNSAFE_IN_SHELL_QUOTES = /["`$]/;

export class UnsafePathError extends Error {}

function shellQuote(value: string): string {
  if (UNSAFE_IN_SHELL_QUOTES.test(value)) {
    throw new UnsafePathError(`The path ${value} contains a quote, backtick or dollar sign; use the JSON (.mcp.json) option instead.`);
  }
  return `"${value}"`;
}

function command(input: SnippetInput): string {
  return input.runtime.kind === 'node' ? 'node' : input.runtime.execPath;
}

function args(input: SnippetInput): string[] {
  return [input.bridgePath];
}

function env(input: SnippetInput): Record<string, string> | undefined {
  return input.runtime.kind === 'electron' ? { ELECTRON_RUN_AS_NODE: '1' } : undefined;
}

/** `claude mcp add ...` for the user scope. `--env` is variadic, so `--transport stdio` follows it and the name is never read as an env pair. */
export function claudeCodeCommand(input: SnippetInput): string {
  const exe = input.runtime.kind === 'node' ? 'node' : shellQuote(input.runtime.execPath);
  const bridge = args(input).map(shellQuote).join(' ');
  const envPart = input.runtime.kind === 'electron' ? ' --env ELECTRON_RUN_AS_NODE=1' : '';
  return `claude mcp add --scope user${envPart} --transport stdio ${MCP_SERVER_NAME} -- ${exe} ${bridge}`;
}

function tomlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export function codexToml(input: SnippetInput): string {
  const lines = [
    `[mcp_servers.${MCP_SERVER_NAME}]`,
    `command = ${tomlString(command(input))}`,
    `args = [${args(input).map(tomlString).join(', ')}]`,
    'startup_timeout_sec = 20',
    'tool_timeout_sec = 600',
    '# Optional: add "--workspace", "<project folder>" to args if Codex does not start the server in your project folder.',
  ];
  const environment = env(input);
  if (environment) {
    lines.push('', `[mcp_servers.${MCP_SERVER_NAME}.env]`, ...Object.entries(environment).map(([name, value]) => `${name} = ${tomlString(value)}`));
  }
  return lines.join('\n');
}

export function mcpJson(input: SnippetInput): string {
  const environment = env(input);
  const entry = { command: command(input), args: args(input), ...(environment ? { env: environment } : {}) };
  return JSON.stringify({ mcpServers: { [MCP_SERVER_NAME]: entry } }, null, 2);
}
