import { page, userEvent } from 'vitest/browser';
import { afterEach, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ActorSuggestion } from '#lib/actors.ts';
import LineupFields from '#lib/components/form/LineupFields.svelte';
import VenueSettings from '#lib/components/VenueSettings.svelte';
import { DEFAULT_ACCESS } from '#lib/epk.ts';
import { accountLayout } from '#lib/testing/account.ts';
import { ada, neon, neonTide } from '#lib/testing/requests.ts';
import { serveSearch } from '#lib/testing/search.ts';
import AdminProject from './admin/projects/[slug]/+page.svelte';
import Space from './admin/spaces/[kind]/[skey]/+page.svelte';
import Staff from './admin/staff/+page.svelte';
import Verifications from './admin/verifications/+page.svelte';
import PressKitAccess from './dashboard/projects/[slug]/press-kits/[rkey]/access/+page.svelte';

const nightshift: ActorSuggestion = {
	did: 'did:plc:nightshift',
	handle: 'nightshift.test',
	displayName: 'Night Shift'
};

const signedIn = { viewer: ada, pendingRequests: 0 };

/** Every field that names one account by handle: how to draw it, the field's label, and the name it posts under. */
const FIELDS = [
	{
		place: 'adding staff',
		label: 'Handle or DID',
		name: 'subject',
		draw: () => render(Staff, { params: {}, form: null, data: { ...signedIn, staff: [], strays: Promise.resolve([]) } })
	},
	{
		place: 'adding someone to a space',
		label: 'Handle or DID',
		name: 'subject',
		draw: () =>
			render(Space, {
				params: { kind: 'performer', skey: 'neon' },
				form: null,
				data: {
					...signedIn,
					space: {
						uri: 'at:space/did:plc:root/computer.localnetwork.space.performer/neon',
						kind: 'performer',
						listed: true,
						createdBy: neon.did,
						createdAt: '2026-01-01T00:00:00Z'
					},
					createdBy: neon,
					roles: ['manager'],
					people: Promise.resolve([]),
					pending: Promise.resolve({ invites: [], requests: [], links: 0 })
				}
			})
	},
	{
		place: 'verifying an account',
		label: 'Handle or DID',
		name: 'subject',
		draw: () =>
			render(Verifications, { params: {}, form: null, data: { ...signedIn, verifications: [], live: {}, subject: '' } })
	},
	{
		place: "adding a project's manager",
		label: 'Add manager',
		name: 'add',
		draw: () =>
			render(AdminProject, {
				params: { slug: 'neon-tide' },
				form: null,
				data: {
					...signedIn,
					project: neonTide,
					values: {},
					managers: [neon],
					trail: [],
					requests: [],
					created: false,
					geocoder: false,
					sets: Promise.resolve([]),
					verifications: null
				}
			})
	},
	{
		place: 'letting someone see a press kit',
		label: 'Add someone',
		name: 'handle',
		draw: () =>
			render(PressKitAccess, {
				params: { slug: 'neon-tide', rkey: 'clubs' },
				form: null,
				data: {
					...accountLayout,
					...signedIn,
					project: neonTide,
					epk: {
						uri: 'at://did:plc:root/computer.localnetwork.epk/clubs',
						did: 'did:plc:root',
						rkey: 'clubs',
						cid: 'bafyepk',
						space: 'at:space/did:plc:root/computer.localnetwork.space/clubs',
						record: { project: neonTide.uri, title: 'Clubs', access: DEFAULT_ACCESS, createdAt: '2026-01-01T00:00:00Z' }
					},
					requests: [],
					grants: []
				}
			})
	},
	{ place: 'filling a lineup', label: 'Performer', name: 'performer', draw: () => render(LineupFields, {}) },
	{
		place: 'blocking someone from a venue',
		label: 'Handle or link',
		name: 'name',
		draw: () =>
			render(VenueSettings, {
				place: { name: 'Tresor', address: { country: 'DE' } },
				approval: 'open',
				can: { edit: false, block: true },
				blocks: []
			})
	}
];

afterEach(() => vi.unstubAllGlobals());

it.each(FIELDS)(
	'suggests accounts when $place, and posts the one picked with the keyboard',
	async ({ label, name, draw }) => {
		const asked = serveSearch('actors', { ni: [nightshift] });
		await draw();
		const field = page.getByRole('combobox', { name: label });

		await userEvent.type(field, 'ni');
		await expect.element(page.getByRole('option', { name: 'Night Shift @nightshift.test' })).toBeVisible();
		await userEvent.keyboard('{ArrowDown}{Enter}');

		expect(asked).toEqual(['/api/actors?q=ni']);
		await expect.element(field).toHaveValue('nightshift.test');
		await expect.element(field).toHaveAttribute('name', name);
	}
);
