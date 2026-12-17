import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { ada, neon } from '#lib/testing/requests.ts';
import Page from './+page.svelte';
import type { PageProps } from './$types';

const renderWith = (filters: Pick<PageProps['data'], 'status' | 'kind' | 'requester'>) =>
	render(Page, {
		params: {},
		form: null,
		data: {
			viewer: ada,
			pendingRequests: 0,
			requests: [],
			counts: { pending: 1, changes_requested: 0, approved: 2, rejected: 0, withdrawn: 0 },
			decided: null,
			...filters
		}
	});

/** The link named `name` in the filter row named `row`. */
const link = (name: string, row: string) => page.getByRole('navigation', { name: row }).getByRole('link', { name });

it('keeps the requester on every status and kind, and drops it for anyone', async () => {
	await renderWith({ status: 'pending', kind: 'claim', requester: neon });
	const requester = `requester=${encodeURIComponent(neon.did)}`;

	await expect.element(link('From @neon.test', 'Requester')).toHaveAttribute('aria-current', 'page');
	await expect
		.element(link('From @neon.test', 'Requester'))
		.toHaveAttribute('href', `?status=pending&kind=claim&${requester}`);
	await expect.element(link('Anyone', 'Requester')).toHaveAttribute('href', '?status=pending&kind=claim');
	await expect.element(link('Approved2', 'Status')).toHaveAttribute('href', `?status=approved&kind=claim&${requester}`);
	await expect.element(link('Any kind', 'Kind')).toHaveAttribute('href', `?status=pending&${requester}`);
});

it('shows no requester filter until one is chosen', async () => {
	await renderWith({ status: 'all', kind: '', requester: null });

	await expect.element(link('Claims', 'Kind')).toHaveAttribute('href', '?status=all&kind=claim');
	await expect.element(page.getByRole('navigation', { name: 'Requester' })).not.toBeInTheDocument();
});
