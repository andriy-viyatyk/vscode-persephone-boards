// One job: load the ESM-only `ai-vision` package from CommonJS code, once, and re-export its types.
// Everything else imports from here, so nothing else touches the ESM import.
export type {
  ICallRequest,
  ICallResult,
  IAiVisionDescriptor,
  IAiVisible,
  IAiMember,
  IAiChild,
  PathSegment,
  SeenKinds,
} from 'ai-vision' with { 'resolution-mode': 'import' };

type AiVisionModule = typeof import('ai-vision', { with: { 'resolution-mode': 'import' } });

let loaded: Promise<AiVisionModule> | undefined;

export function loadAiVision(): Promise<AiVisionModule> {
  loaded ??= import('ai-vision');
  return loaded;
}
