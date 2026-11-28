// Persephone's board compatibility rules (`shared/version-utils.ts` getBoardCompatibility, without the
// `minAppVersion` rule, which plays no part for local boards). Pure: no `vscode` import.
import {
  OBJECT_PERMISSION_BRIDGE_VERSION,
  PERSEPHONE_BRIDGE_VERSION,
  compareVersions,
  normalizeVersionRequirement,
} from '../bridge/persephoneVersion';

export interface BoardCompatibilityInput {
  /** Raw or normalized `minBridgeVersion`; anything unusable counts as absent. */
  minBridgeVersion?: unknown;
  /** True when the manifest `permissions` is an object. */
  requiresMinBridgeVersion?: boolean;
}

export type BoardCompatibility = { compatible: true } | { compatible: false; reason: string };

export function getBoardCompatibility(input: BoardCompatibilityInput): BoardCompatibility {
  const minBridgeVersion = normalizeVersionRequirement(input.minBridgeVersion);
  if (
    input.requiresMinBridgeVersion &&
    (!minBridgeVersion || compareVersions(minBridgeVersion, OBJECT_PERMISSION_BRIDGE_VERSION) > 0)
  ) {
    return {
      compatible: false,
      reason: `Object-form board permissions require minBridgeVersion ${OBJECT_PERMISSION_BRIDGE_VERSION} or newer.`,
    };
  }
  if (minBridgeVersion && compareVersions(PERSEPHONE_BRIDGE_VERSION, minBridgeVersion) > 0) {
    return {
      compatible: false,
      reason: `Requires bridge ${minBridgeVersion} or newer (current ${PERSEPHONE_BRIDGE_VERSION}).`,
    };
  }
  return { compatible: true };
}
