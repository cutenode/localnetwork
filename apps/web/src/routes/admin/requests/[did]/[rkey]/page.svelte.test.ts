import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ProfileView, Viewer } from '#lib/types.ts';
import { ada, harbour, request } from '#lib/testing/requests.ts';
import Page from './+page.svelte';
import { ADDRESS } from '#lib/places.ts';

const DJ = 'did:plc:neon';

const staff: Viewer = {
	did: 'did:plc:mod',
	handle: 'mod.test',
	roles: ['moderator'],
	isAdmin: false,
	isStaff: true,
	spacesCapable: true
};

const profile: ProfileView = {
	did: DJ,
	uri: `at://${DJ}/computer.localnetwork.profile/self`,
	cid: 'bafynow',
	record: {
		basics: { name: 'Neon', location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } },
		performer: { tagline: 'Hypnotic techno', genres: ['techno'] },
		createdAt: '2026-10-30T00:00:00Z',
		updatedAt: '2026-10-30T00:00:00Z'
	},
	avatarUrl: null
};

const base = {
	viewer: staff,
	pendingRequests: 1,
	request: request('list'),
	listing: null,
	decided: null,
	history: [],
	trail: [],
	verification: null
};

it('shows staff the profile to list, and flags a change since the request', async () => {
	await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3klist' },
		data: { ...base, listing: { profile, changed: true, listed: false } },
		form: null
	});

	await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Listing: @neon.test');
	await expect.element(page.getByText('Hypnotic techno')).toBeInTheDocument();
	await expect.element(page.getByText('techno · Berlin, DE')).toBeInTheDocument();
	await expect.element(page.getByText(/Their profile changed since they asked/)).toBeInTheDocument();
	await expect.element(page.getByRole('link', { name: 'Open their profile' })).toHaveAttribute('href', '/@neon.test');
	await expect.element(page.getByRole('radio', { name: 'Approve and list' })).not.toBeChecked();
});

it('starts a decision on a claim with no outcome picked, and says what approving a venue claim does', async () => {
	await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3kclaim' },
		data: {
			...base,
			viewer: ada,
			request: request('claim', {
				requester: harbour,
				venue: { key: '3kv', name: 'Tresor' },
				record: {
					kind: 'claim',
					space: 'at://did:plc:root/computer.localnetwork.space.venue/3kv',
					claim: { relationship: 'owner', evidence: 'I run the door' },
					createdAt: '2026-10-01T00:00:00Z'
				}
			})
		},
		form: null
	});

	await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Claim: Tresor');
	await expect.element(page.getByText(/Approving adds them to Tresor's space as an owner/)).toBeInTheDocument();
	await expect.element(page.getByRole('radio', { name: 'Approve and add as owner' })).not.toBeChecked();
	const submit = page.getByRole('button', { name: 'Submit decision' });
	await expect.element(submit).toBeDisabled();
	await page.getByRole('radio', { name: 'Reject' }).click();
	await expect.element(submit).toBeEnabled();
});

it("shows staff the unclaimed DJ a claim is for, with the host's links to check, and says when someone else got it first", async () => {
	await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3kclaim' },
		data: {
			...base,
			request: request('claim', {
				performer: {
					name: 'DJ Ada',
					path: '/dj/3kada22222222/dj-ada',
					links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' }],
					claimedBy: 'did:plc:bo'
				},
				record: {
					kind: 'claim',
					performer: 'at://did:plc:root/computer.localnetwork.performer.unclaimed/3kada22222222',
					claim: { relationship: 'self', evidence: 'My SoundCloud bio says localnetwork @neon.test' },
					createdAt: '2026-10-01T00:00:00Z'
				}
			})
		},
		form: null
	});

	await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Claim: DJ Ada');
	await expect.element(page.getByRole('link', { name: 'DJ Ada' })).toHaveAttribute('href', '/dj/3kada22222222/dj-ada');
	await expect.element(page.getByRole('link', { name: 'https://soundcloud.com/ada' })).toBeInTheDocument();
	await expect.element(page.getByText('Someone else claimed this DJ already.')).toBeInTheDocument();
});

it('offers to approve a claim on an unclaimed DJ, and says what the last decision did', async () => {
	await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3kclaim' },
		data: { ...base, viewer: ada, request: request('claim'), decided: 'Approved, and the DJ is theirs now' },
		form: null
	});

	await expect.element(page.getByRole('radio', { name: 'Approve the claim' })).toBeInTheDocument();
	await expect
		.element(page.getByText('Approved, and the DJ is theirs now. This is the next oldest request waiting for review.'))
		.toBeInTheDocument();
});

it('shows a decided request without the decision form', async () => {
	await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3kclaim' },
		data: {
			...base,
			request: request('claim', { status: 'rejected', decision: { by: ada, at: '2026-10-02T00:00:00Z', reason: 'No' } })
		},
		form: null
	});

	await expect.element(page.getByRole('heading', { name: 'Decision', exact: true })).toBeInTheDocument();
	await expect.element(page.getByRole('button', { name: 'Submit decision' })).not.toBeInTheDocument();
});

it('tells staff when the requester deleted what a decided request said', async () => {
	const decided = {
		status: 'rejected' as const,
		decision: { by: ada, at: '2026-10-02T00:00:00Z', reason: 'Duplicate' }
	};

	const { rerender } = await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3kclaim' },
		data: { ...base, request: request('claim', decided) },
		form: null
	});

	await expect.element(page.getByText(/they deleted what it said/)).not.toBeInTheDocument();
	await rerender({ data: { ...base, request: request('claim', { ...decided, deletedAt: '2026-10-05T12:00:00Z' }) } });
	await expect.element(page.getByText(/they deleted what it said/)).toBeVisible();
});
