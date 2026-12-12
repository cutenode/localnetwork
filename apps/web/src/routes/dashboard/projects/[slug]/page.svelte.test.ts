import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { DjActivity } from '#lib/dj.ts';
import type { ProjectView, RequestView, Viewer } from '#lib/types.ts';
import Page from './+page.svelte';

const neon: ProjectView = {
	uri: 'at://did:plc:root/computer.localnetwork.project/2',
	rkey: '2',
	cid: 'c',
	slug: 'neon-tide',
	profile: { name: 'Neon Tide', kind: 'solo', genres: ['techno'], location: { city: 'Berlin', country: 'DE' } },
	managers: ['did:plc:neon', 'did:plc:co'],
	status: 'active',
	revision: 1,
	createdBy: 'did:plc:a',
	createdAt: '2026-01-01T00:00:00Z',
	updatedAt: '2026-01-01T00:00:00Z',
	avatarUrl: null
};

const viewer: Viewer = {
	did: 'did:plc:neon',
	handle: 'neon.test',
	roles: [],
	isAdmin: false,
	isStaff: false,
	spacesCapable: true
};

const base = {
	viewer,
	pendingRequests: 0,
	unread: 0,
	waiting: 0,
	needs: [],
	access: Promise.resolve([]),
	projects: Promise.resolve([neon]),
	sections: Promise.resolve(null),
	project: neon,
	managers: [
		{ did: 'did:plc:neon', handle: 'neon.test' },
		{ did: 'did:plc:co', handle: 'co.test' }
	],
	pendingUpdate: null,
	stats: []
};

it("links to the project's sections, its public page, and how to publish stats", async () => {
	await render(Page, { params: { slug: 'neon-tide' }, data: base, form: null });

	await expect
		.element(page.getByRole('link', { name: 'Propose changes' }))
		.toHaveAttribute('href', '/dashboard/projects/neon-tide/profile');
	await expect
		.element(page.getByRole('link', { name: 'View public page' }))
		.toHaveAttribute('href', '/projects/neon-tide');
	await expect.element(page.getByRole('link', { name: 'locallibrary' })).toHaveAttribute('href', '/tools/locallibrary');
	await expect.element(page.getByText('@co.test')).toBeInTheDocument();
	await expect.element(page.getByText('Public. Anyone can find it.')).toBeInTheDocument();
});

it('sends a manager with changes waiting to their request', async () => {
	// SAFETY: the page reads only the open request's key.
	const pendingUpdate = { repoDid: 'did:plc:dj', rkey: '3kreq' } as RequestView;

	await render(Page, {
		params: { slug: 'neon-tide' },
		data: { ...base, project: { ...neon, status: 'hidden' }, pendingUpdate },
		form: null
	});

	await expect
		.element(page.getByRole('link', { name: 'View review request' }))
		.toHaveAttribute('href', '/dashboard/account/requests/did:plc:dj/3kreq');
	await expect.element(page.getByRole('link', { name: 'Propose changes' })).not.toBeInTheDocument();
	await expect.element(page.getByText('Not public yet. Only its managers and staff can see it.')).toBeInTheDocument();
});

it('sums up what the viewer has published', async () => {
	const stats: DjActivity[] = [
		{
			did: 'did:plc:neon',
			handle: 'neon.test',
			profile: { generatedAt: new Date(Date.now() - 3 * 86_400_000).toISOString() },
			sets: []
		}
	];

	const { rerender } = await render(Page, {
		params: { slug: 'neon-tide' },
		data: { ...base, stats },
		form: null
	});

	await expect.element(page.getByText('Stats published 3 days ago')).toBeInTheDocument();
	await rerender({ data: { ...base, stats: [] } });
	await expect.element(page.getByText('Nothing published yet')).toBeInTheDocument();
});
