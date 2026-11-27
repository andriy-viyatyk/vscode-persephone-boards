// One job: the `guides` node, a small set of static pages. No search, no filesystem.
import type { IAiChild, IAiVisible } from '../aiVisionLoader';
import { GUIDE_PAGES } from '../guides/guidePages';

export function createGuidesNode(pages: Record<string, string> = GUIDE_PAGES): IAiVisible {
  return {
    aiVision: {
      kind: 'Guides',
      summary: 'Short guides on using this tool.',
      members: [],
      help: 'Static pages. Read one with guides["<key>"], for example guides["overview"]. The keys are listed below this node.',
      children: (): readonly IAiChild[] =>
        Object.keys(pages).map((key) => ({ segment: `["${key}"]`, kind: 'GuidePage', summary: `Guide page "${key}".` })),
      index: (key) => (typeof key === 'string' && Object.hasOwn(pages, key) ? pages[key] : undefined),
    },
  };
}
