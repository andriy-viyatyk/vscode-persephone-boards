// One job: map a call outcome to an MCP tool result, and run `tools/call` over an injected `invoke`. No `vscode` import.
import type { CallOutcome } from '../agent/callAdapter';

export interface ToolContentText {
  type: 'text';
  text: string;
}

export interface ToolContentImage {
  type: 'image';
  data: string;
  mimeType: string;
}

export interface ToolResult {
  content: Array<ToolContentText | ToolContentImage>;
  isError?: boolean;
}

/** Images first, then one text block per entry (the same order as the chat tool). */
export function outcomeToToolResult(outcome: CallOutcome): ToolResult {
  const content: ToolResult['content'] = [
    ...outcome.images.map((image): ToolContentImage => ({ type: 'image', data: Buffer.from(image.bytes).toString('base64'), mimeType: image.mimeType })),
    ...outcome.blocks.map((text): ToolContentText => ({ type: 'text', text })),
  ];
  return outcome.isError ? { content, isError: true } : { content };
}

export type InvokeCall = (raw: unknown) => Promise<CallOutcome>;

export async function runCallTool(invoke: InvokeCall, args: unknown): Promise<ToolResult> {
  return outcomeToToolResult(await invoke(args ?? {}));
}

export function errorToolResult(message: string): ToolResult {
  return { content: [{ type: 'text', text: message }], isError: true };
}
