// One job: the flow of "Set up MCP for Agents" over injected ports: remote check, turn the setting on, install the bridge,
// detect the runtime, offer the four ways to connect an agent. No `vscode` import.
import type { InstallResult } from '../bridgeInstaller';
import { claudeCodeCommand, codexToml, mcpJson, MCP_SERVER_NAME, UnsafePathError, type SnippetInput } from './mcpSetupSnippets';
import { describeRuntime, type Runtime } from './runtimeDetection';

export interface SetupPorts {
  remoteName(): string | undefined;
  isEnabled(): boolean;
  enable(): Promise<void>;
  /** Installs the bridge and returns its stable path; throws on failure. */
  installBridge(): InstallResult;
  detectRuntime(): Promise<Runtime>;
  pick(items: SetupPickItem[]): Promise<SetupPickItem | undefined>;
  runInTerminal(command: string): void;
  copy(text: string): Promise<void>;
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

export interface SetupPickItem {
  id: 'claudeTerminal' | 'claudeCopy' | 'codexCopy' | 'jsonCopy';
  label: string;
  description: string;
  detail?: string;
}

export const SETUP_TITLE = 'Set up MCP for Agents';

export interface PreparedSetup {
  input: SnippetInput;
  /** Undefined when the bridge path cannot be quoted for a shell. */
  claudeCommand: string | undefined;
  description: string;
}

/** Remote check, optional enable, bridge install, runtime detection, snippets. Undefined after a refusal (already reported). */
export async function prepareSetup(ports: SetupPorts, options: { enable: boolean }): Promise<PreparedSetup | undefined> {
  if (ports.remoteName() !== undefined) {
    ports.warn('MCP setup works for local windows only: agents on your machine cannot reach the extension host of a remote window.');
    return undefined;
  }
  const wasEnabled = ports.isEnabled();
  if (!wasEnabled && options.enable) {
    await ports.enable();
  }
  let bridgePath: string;
  try {
    bridgePath = ports.installBridge().path;
  } catch (error) {
    ports.error(`Persephone Boards: could not install the MCP bridge (${error instanceof Error ? error.message : String(error)}).`);
    return undefined;
  }
  const runtime = await ports.detectRuntime();
  const input: SnippetInput = { runtime, bridgePath };
  let claudeCommand: string | undefined;
  try {
    claudeCommand = claudeCodeCommand(input);
  } catch (error) {
    if (!(error instanceof UnsafePathError)) {
      throw error;
    }
    ports.warn(error.message);
  }
  if (!wasEnabled && !options.enable) {
    ports.warn('The MCP server is off, so this config cannot connect yet. Turn it on in the Persephone Boards settings.');
  }
  return { input, claudeCommand, description: describeRuntime(runtime) };
}

export async function performSetupChoice(ports: SetupPorts, prepared: PreparedSetup, id: SetupPickItem['id']): Promise<void> {
  const { input, claudeCommand } = prepared;
  switch (id) {
    case 'claudeTerminal':
      ports.runInTerminal(claudeCommand ?? '');
      ports.info(`Restart your agent session; check with \`claude mcp list\`. If ${MCP_SERVER_NAME} already exists, run \`claude mcp remove ${MCP_SERVER_NAME} --scope user\` first.`);
      return;
    case 'claudeCopy':
      await ports.copy(claudeCommand ?? '');
      ports.info('Claude Code command copied. Run it in a terminal, then restart your agent session.');
      return;
    case 'codexCopy':
      await ports.copy(codexToml(input));
      ports.info('Codex config copied. Add it to ~/.codex/config.toml and restart Codex.');
      return;
    case 'jsonCopy':
      await ports.copy(mcpJson(input));
      ports.info('JSON copied. Put it in .mcp.json (project) or your client\'s MCP config.');
      return;
  }
}

export async function runSetupMcp(ports: SetupPorts): Promise<void> {
  const prepared = await prepareSetup(ports, { enable: true });
  if (!prepared) {
    return;
  }
  const { claudeCommand, description } = prepared;
  const items: SetupPickItem[] = [];
  if (claudeCommand !== undefined) {
    items.push(
      { id: 'claudeTerminal', label: 'Add to Claude Code (user scope)', description, detail: claudeCommand },
      { id: 'claudeCopy', label: 'Copy Claude Code command', description },
    );
  }
  items.push(
    { id: 'codexCopy', label: 'Copy Codex config (~/.codex/config.toml snippet)', description },
    { id: 'jsonCopy', label: 'Copy JSON (.mcp.json)', description },
  );
  const choice = await ports.pick(items);
  if (!choice) {
    return;
  }
  await performSetupChoice(ports, prepared, choice.id);
}
