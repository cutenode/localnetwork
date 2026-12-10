import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { DjActivity } from '#lib/dj.ts';
import type { EpkDashboard, EpkDraftView, EpkView } from '#lib/epk.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import type { ProjectView, RequestView, ShowView, Viewer } from '#lib/types.ts';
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

const show = (did: string, rkey: string, name: string): ShowView => ({
	uri: `at://${did}/computer.localnetwork.show/${rkey}`,
	cid: 'c',
	did,
	rkey,
	project: neon,
	record: {
		project: neon.uri,
		event: { uri: `at://${did}/community.lexicon.calendar.event/${rkey}`, cid: 'e' },
		name,
		startsAt: '2026-11-07T23:00:00+01:00',
		endsAt: '2026-11-08T06:00:00+01:00',
		venue: 'Halle Nord',
		location: { city: 'Berlin', country: 'DE' },
		status: EVENT_STATUS.scheduled,
		createdAt: '2026-10-01T00:00:00Z'
	}
});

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
	shows: Promise.resolve([]),
	edited: Promise.resolve([]),
	kits: Promise.resolve(null),
	stats: []
};

it("lists the project's shows, with edit links on the viewer's own and a note on ones another app changed", async () => {
	const own = show('did:plc:neon', 'a', 'Tidal Hours');
	const theirs = show('did:plc:co', 'b', 'Closing Party');

	await render(Page, {
		params: { slug: 'neon-tide' },
		data: { ...base, shows: Promise.resolve([own, theirs]), edited: Promise.resolve([own.uri]) },
		form: null
	});

	await expect
		.element(page.getByRole('link', { name: 'Edit Tidal Hours' }))
		.toHaveAttribute('href', '/dashboard/projects/neon-tide/shows/a');
	await expect.element(page.getByRole('link', { name: 'Edit Closing Party' })).not.toBeInTheDocument();
	await expect.element(page.getByText(/Changed in another calendar app/)).toBeInTheDocument();
	await expect
		.element(page.getByRole('link', { name: 'Announce a show' }))
		.toHaveAttribute('href', '/dashboard/projects/neon-tide/shows/new');
});

it("links to the project's sections, its public page, and how to publish stats", async () => {
	await render(Page, { params: { slug: 'neon-tide' }, data: base, form: null });

	await expect
		.element(page.getByRole('link', { name: 'Propose changes' }))
		.toHaveAttribute('href', '/dashboard/projects/neon-tide/profile');
	await expect
		.element(page.getByRole('link', { name: 'Press kits' }))
		.toHaveAttribute('href', '/dashboard/projects/neon-tide/press-kits');
	await expect
		.element(page.getByRole('link', { name: 'View public page' }))
		.toHaveAttribute('href', '/projects/neon-tide');
	await expect.element(page.getByRole('link', { name: 'locallibrary' })).toHaveAttribute('href', '/tools/locallibrary');
	await expect.element(page.getByText('@co.test')).toBeInTheDocument();
	await expect.element(page.getByText('Public. Anyone can find it.')).toBeInTheDocument();
	await expect.element(page.getByText('No upcoming shows')).toBeInTheDocument();
});

it('sends a manager with changes waiting to their request, and holds shows for a hidden project', async () => {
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
	await expect.element(page.getByRole('link', { name: 'Announce a show' })).not.toBeInTheDocument();
});

it('holds a row of room for each upcoming show the project has while they load', async () => {
	const loading = new Promise<never>(() => {});

	await render(Page, {
		params: { slug: 'neon-tide' },
		data: {
			...base,
			project: { ...neon, counts: { pressKits: 0, upcomingShows: 3, djs: 0 } },
			shows: loading,
			edited: loading
		},
		form: null
	});

	const placeholder = page.getByRole('list', { name: 'Loading shows' });
	await expect.element(placeholder).toBeInTheDocument();
	expect(placeholder.element().children).toHaveLength(3);
});

it('sums up the press kits, their drafts, and what the viewer has published', async () => {
	// SAFETY: the summary reads only each draft's status.
	const draft = (status: EpkDraftView['status']) => ({ status }) as EpkDraftView;

	// SAFETY: and only how many press kits there are.
	const epk = {} as EpkView;

	const kits: EpkDashboard = {
		kits: [
			{ epk, drafts: [draft('behind')] },
			{ epk, drafts: [] }
		],
		drafts: [draft('new')]
	};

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
		data: { ...base, kits: Promise.resolve(kits), stats },
		form: null
	});

	await expect.element(page.getByText('2 press kits · 2 drafts, 1 behind')).toBeInTheDocument();
	await expect.element(page.getByText('Stats published 3 days ago')).toBeInTheDocument();
	await rerender({ data: { ...base, kits: Promise.resolve({ kits: [], drafts: [] }), stats: [] } });
	await expect.element(page.getByText('No press kits yet')).toBeInTheDocument();
	await expect.element(page.getByText('Nothing published yet')).toBeInTheDocument();
});
