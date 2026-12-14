import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { accountLayout } from '#lib/testing/account.ts';
import { ada, neon, request } from '#lib/testing/requests.ts';
import Page from './+page.svelte';

const viewer = { ...ada, did: neon.did, handle: neon.handle, roles: [], isAdmin: false, isStaff: false };

const claim = request('claim', { venue: { key: '3kv', name: 'Tresor' } });

const base = { ...accountLayout, viewer, request: claim, submitted: true };

it('confirms a sent request in plain words, without where the record is stored', async () => {
	await render(Page, { params: { did: 'did:plc:dj', rkey: '3kclaim' }, data: base, form: null });

	await expect.element(page.getByRole('heading', { level: 1 })).toHaveTextContent('Claim: Tresor');
	await expect.element(page.getByText('Sent to staff. Nothing needed from you.')).toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'Your claim' })).toBeInTheDocument();
	expect(document.body.textContent).not.toMatch(/at:\/\/|PDS|moderation space/);
});

it('opens the claim to edit while it waits for review', async () => {
	await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3kclaim' },
		data: { ...base, submitted: false },
		form: null
	});

	await page.getByRole('button', { name: 'Edit request' }).click();
	await expect.element(page.getByRole('button', { name: 'Save and resubmit' })).toBeInTheDocument();
});

it('says when the requester deleted what a decided request said', async () => {
	const decided = {
		venue: claim.venue,
		status: 'rejected' as const,
		decision: { by: ada, at: '2026-10-02T00:00:00Z', reason: 'Duplicate' }
	};

	const { rerender } = await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3kclaim' },
		data: { ...base, submitted: false, request: request('claim', decided) },
		form: null
	});

	await expect.element(page.getByText(/you deleted what it said/)).not.toBeInTheDocument();
	await rerender({
		data: { ...base, submitted: false, request: request('claim', { ...decided, deletedAt: '2026-10-05T12:00:00Z' }) }
	});
	await expect.element(page.getByText(/you deleted what it said/)).toBeVisible();
});

it('lets a DJ sent back for changes send their listing request again once their profile is updated', async () => {
	const listing = request('list', {
		status: 'changes_requested',
		decision: { by: ada, at: '2026-10-02T00:00:00Z', reason: 'Add a photo' }
	});

	const { rerender } = await render(Page, {
		params: { did: 'did:plc:dj', rkey: '3klist' },
		data: { ...base, submitted: false, request: listing },
		form: null
	});

	await expect.element(page.getByRole('link', { name: 'Edit your profile' })).toBeInTheDocument();
	await expect.element(page.getByRole('textbox', { name: 'Note' })).toBeInTheDocument();
	await expect.element(page.getByRole('button', { name: "I've updated my profile" })).toBeInTheDocument();

	// While it waits for review there's nothing to send back.
	await rerender({ data: { ...base, submitted: false, request: { ...listing, status: 'pending', decision: null } } });
	await expect.element(page.getByRole('button', { name: "I've updated my profile" })).not.toBeInTheDocument();
});
