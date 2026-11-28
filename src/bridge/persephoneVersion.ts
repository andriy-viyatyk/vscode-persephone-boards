// The Persephone bridge version this extension implements, and the version helpers boards are checked
// with. Ports of persephone `src/shared/version-utils.ts` (parseVersion, compareVersions,
// normalizeVersionRequirement). Pure and import-free on purpose: the extension host and the webview
// builds both import it.
//
// The pin may only move after the contract review of doc/persephone-subset.md section 1.

/** The Persephone bridge version this extension is compatible with. */
export const PERSEPHONE_BRIDGE_VERSION = '1.67.0';

/** First bridge that understands object-form enforced permissions. */
export const OBJECT_PERMISSION_BRIDGE_VERSION = '1.30.0';

export function parseVersion(version: string): number[] {
  return version
    .replace(/^v/, '')
    .split('.')
    .map((part) => parseInt(part, 10) || 0);
}

/** Returns 1 if `latest` > `current`, -1 if `latest` < `current`, 0 if equal. */
export function compareVersions(current: string, latest: string): number {
  const currentParts = parseVersion(current);
  const latestParts = parseVersion(latest);
  const length = Math.max(currentParts.length, latestParts.length);
  for (let index = 0; index < length; index++) {
    const currentPart = currentParts[index] || 0;
    const latestPart = latestParts[index] || 0;
    if (latestPart > currentPart) {
      return 1;
    }
    if (latestPart < currentPart) {
      return -1;
    }
  }
  return 0;
}

/** A usable semver-like version requirement (trimmed), or undefined for malformed input. */
export function normalizeVersionRequirement(raw: unknown): string | undefined {
  if (typeof raw !== 'string') {
    return undefined;
  }
  const version = raw.trim();
  return /^v?\d+(?:\.\d+)*$/.test(version) ? version : undefined;
}
