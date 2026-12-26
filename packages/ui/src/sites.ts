import type { Site } from './site.ts';

const files = import.meta.glob<Site>('./sites/*.ts', { eager: true, import: 'default' });

/**
 * Every site in localnetwork, in the switcher's order. A new site is a new file in sites/. They're collected here, apart
 * from site.ts, so the frame's components can use site.ts without every page loading every site.
 */
export const sites: Site[] = Object.values(files).toSorted((a, b) => a.order - b.order);
