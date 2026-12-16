import { page } from 'vitest/browser';
import { beforeEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import { ada } from '#lib/testing/requests.ts';
import '../layout.css';
import Page from './+page.svelte';

beforeEach(loadFonts);

const entry = (seq: number, summary: string) => ({
	id: `e${seq}`,
	seq,
	actorDid: ada.did,
	actor: ada,
	actorRole: 'admin',
	action: 'project.update',
	subject: null,
	subjectKind: null,
	summary,
	changes: null,
	details: null,
	outcome: 'success',
	reason: null,
	via: 'web',
	createdAt: '2026-10-01T00:00:00Z',
	prevHash: '',
	hash: 'h',
	rootStatus: 'verified' as const,
	rootUri: null,
	rootCid: null,
	rootAttempts: 0,
	rootError: null,
	actorStatus: 'verified' as const,
	actorUri: null,
	actorCid: null,
	actorAttempts: 0,
	actorError: null,
	nextAttemptAt: null
});

// Each summary sits right above its actor's handle link, so it needs a 24px target of its own (WCAG 2.5.8).
it('gives each latest activity link a target at least 24px tall', async () => {
	await render(Page, {
		params: {},
		data: {
			viewer: ada,
			permissions: [],
			pendingRequests: 0,
			requests: { pending: 0, approved: 0, rejected: 0, changes_requested: 0, withdrawn: 0 },
			directory: { total: 0, djs: 0, cityCount: 0, genres: [], cities: [] },
			audit: { total: 2, pending: 0, failed: 0, unsupported: 0 },
			recent: [entry(2, 'Updated Neon Tide'), entry(1, 'Hid Glow')],
			syncErrors: 0,
			spaces: 0,
			pending: []
		},
		form: null
	});

	for (const name of ['Updated Neon Tide', 'Hid Glow']) {
		const link = page.getByRole('link', { name }).element();

		expect(link.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
	}
});
