import type { IAiMember } from './aiVisionLoader';

/**
 * A member of an agent-tree node. A method marked `readOnly` must have no side effects (the same
 * rule as property getters): it is classified as a read, so it runs without confirmation and is
 * allowed in Restricted Mode.
 */
export interface AgentMember extends IAiMember {
  readOnly?: boolean;
}
