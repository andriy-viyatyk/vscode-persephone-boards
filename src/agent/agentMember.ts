import type { IAiMember } from './aiVisionLoader';

/**
 * A member of an agent-tree node. A method marked `readOnly` must have no side effects (the same
 * rule as property getters): it is classified as a read, so it is
 * allowed in Restricted Mode.
 *
 * A method with `classifyArgs` decides its own read / non-read answer from its arguments (it takes
 * precedence over `readOnly`). It must be free of side effects and must answer `method` when in doubt;
 * a throw counts as `method`. `describeArgs` supplies a short description of a
 * non-read answer (information only; nothing asks for confirmation).
 */
export interface AgentMember extends IAiMember {
  readOnly?: boolean;
  classifyArgs?: (args: unknown[]) => Promise<'read' | 'method'>;
  describeArgs?: (args: unknown[]) => { title?: string; text: string };
}
