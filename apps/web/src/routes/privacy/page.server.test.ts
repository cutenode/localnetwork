import { expect, it } from 'vitest';
import { loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { load } from './+page.server.ts';

const app = {
	epkViews: { retentionDays: 90 },
	config: { publicUrl: 'https://localnetwork.computer', sessionDays: 30 }
};

it('says how long press kit views and sign-ins are kept, under the canonical /privacy address', async () => {
	const data = await loadRoute<PageServerData>(load, { app, url: '/privacy' });

	expect(data.retentionDays).toBe(90);
	expect(data.sessionDays).toBe(30);
	expect(data.meta).toMatchObject({ title: 'Privacy', url: 'https://localnetwork.computer/privacy' });
});

it("shows localtoolbox's privacy policy, its README's Privacy section, and none of the README past it", async () => {
	const { localtoolboxHtml } = await loadRoute<PageServerData>(load, { app, url: '/privacy' });

	expect(localtoolboxHtml).toContain('This section is localtoolbox&#39;s privacy policy.');
	expect(localtoolboxHtml).toContain('<h3 id="what-leaves-the-browser-and-where-to">');
	expect(localtoolboxHtml).toContain('Chrome Web Store User Data');
	expect(localtoolboxHtml).toContain('href="https://github.com/cutenode/localnetwork/issues"');
	expect(localtoolboxHtml).not.toContain('pnpm build');
});
