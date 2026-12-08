import readme from '../../../../localtoolbox/README.md?raw';
import { pageMeta } from '#lib/server/meta.ts';
import { renderMarkdown } from '#lib/server/tools/markdown.ts';
import { localtoolbox } from '#lib/tools/localtoolbox.ts';
import type { PageServerLoad } from './$types';

const README = 'apps/localtoolbox/README.md';

/**
 * localtoolbox's privacy policy is its README's Privacy section, written from its code, which its own tests read as
 * the extension's spec. This page shows that section as it stands, so there's one copy to keep true.
 */
const privacy = /^## Privacy\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(readme)?.[1];

if (!privacy) throw new Error(`${README} has no Privacy section`);

const localtoolboxHtml = renderMarkdown(privacy, localtoolbox, README);

export const load: PageServerLoad = ({ locals }) => ({
	retentionDays: locals.app.epkViews.retentionDays,
	sessionDays: locals.app.config.sessionDays,
	localtoolboxHtml,
	meta: pageMeta(locals.app.config.publicUrl, {
		title: 'Privacy',
		description: 'What Local Network stores, where each kind of data lives, and who can read it.',
		path: '/privacy'
	})
});
