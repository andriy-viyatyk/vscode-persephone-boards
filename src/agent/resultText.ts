// One job: turn an ai-vision result into text blocks and cap the total length. Pure.
import type { ICallResult } from './aiVisionLoader';

export const MAX_RESULT_CHARS = 60_000;

export function resultToBlocks(result: ICallResult): string[] {
  const blocks: string[] = [];
  if (result.error !== undefined) {
    const error: Record<string, unknown> = { error: result.error };
    if (result.code !== undefined) {
      error.code = result.code;
    }
    if (result.resolvedUpTo !== undefined) {
      error.resolvedUpTo = result.resolvedUpTo;
    }
    blocks.push(JSON.stringify(error));
  } else {
    blocks.push(JSON.stringify(result.result === undefined ? null : result.result));
  }
  if (result.warning) {
    blocks.push(`Warning: ${result.warning}`);
  }
  if (result.hint?.text) {
    blocks.push(result.hint.text);
  }
  return blocks;
}

/** Cuts the blocks to `maxChars` in total and appends a note when something was dropped. */
export function capBlocks(blocks: string[], maxChars: number = MAX_RESULT_CHARS): string[] {
  const total = blocks.reduce((sum, block) => sum + block.length, 0);
  if (total <= maxChars) {
    return blocks;
  }
  const kept: string[] = [];
  let remaining = maxChars;
  for (const block of blocks) {
    if (remaining <= 0) {
      break;
    }
    kept.push(block.length <= remaining ? block : block.slice(0, remaining));
    remaining -= block.length;
  }
  kept.push(`[output truncated: ${maxChars} of ${total} characters; narrow the path or lower maxLength]`);
  return kept;
}
