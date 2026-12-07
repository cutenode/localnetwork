import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { ComponentProps } from 'svelte';
import { djProfileSchema } from '#lib/dj-schema.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import DjStats from './DjStats.svelte';
import BookingHome from './home/BookingHome.svelte';
import MixReport from './mix/MixReport.svelte';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { ada } from '#lib/testing/requests.ts';
import type { FlagGroupView, FlagView, ProjectView } from '#lib/types.ts';
import FlagPage from '../../routes/admin/flags/[key]/+page.svelte';
import FlagGroupsPage from '../../routes/admin/flags/groups/+page.svelte';
import FlagGroupPage from '../../routes/admin/flags/groups/[rkey]/+page.svelte';
import PressKits from '../../routes/projects/[slug]/press-kits/+page.svelte';
// The faces come from the site's stylesheet, so the tests draw with it.
import '../../routes/layout.css';

/** The first family an element draws in, without its quotes. */
const face = (element: Element) => getComputedStyle(element).fontFamily.split(',')[0].replaceAll('"', '');

beforeEach(() => page.viewport(1280, 800));

afterEach(() => page.viewport(414, 896));

describe('stats at a heading size', () => {
	it('keep DjStats in the data face', async () => {
		const profile = djProfileSchema.parse({
			generatedAt: '2026-10-01T00:00:00Z',
			tempo: { low: 120, high: 124, median: 122 }
		});

		await render(DjStats, { profile });

		expect(face(page.getByText(/^120–124/).element())).toBe('JetBrains Mono Variable');
	});

	it("keep the mix report's stats in the data face", async () => {
		await render(MixReport, { report: sampleReport });

		const coverage = page.getByRole('definition').filter({ hasText: /^\d+%$/ });
		expect(face(coverage.element())).toBe('JetBrains Mono Variable');
	});
});

describe('labels inside a heading', () => {
	it("set a tool's kind in the text face", async () => {
		const data: ComponentProps<typeof BookingHome>['data'] = {
			social: false,
			shows: Promise.resolve([]),
			tracks: Promise.resolve([]),
			viewer: null,
			pendingRequests: 0,
			meta: PAGE_META,
			geocoder: false,
			recent: [],
			stats: { active: 0, cities: 0, unclaimed: 0 },
			genres: [],
			cities: [],
			tools: [{ id: 'localthing', name: 'localthing', kind: 'Chrome extension', tagline: 'Does a thing.', lines: [] }]
		};

		await render(BookingHome, { data });

		expect(face(page.getByText('Chrome extension').element())).toBe('Onest Variable');
	});

	it("set a DJ's handle beside a press kit's Sound heading in the text face", async () => {
		const project: ProjectView = {
			uri: 'at://did:plc:root/computer.localnetwork.project/2',
			rkey: '2',
			cid: 'c',
			slug: 'neon-tide',
			profile: { name: 'Neon Tide', kind: 'group', genres: [], location: { city: 'Berlin', country: 'DE' } },
			managers: ['did:plc:neon', 'did:plc:tide'],
			status: 'active',
			revision: 1,
			createdBy: 'did:plc:a',
			createdAt: '2026-01-01T00:00:00Z',
			updatedAt: '2026-01-01T00:00:00Z',
			avatarUrl: null
		};

		const profile = djProfileSchema.parse({
			generatedAt: '2026-10-01T00:00:00Z',
			tempo: { low: 120, high: 124, median: 122 }
		});

		const account = (did: string, handle: string) => ({ did, handle, profile, sets: [] });
		await render(PressKits, {
			params: { slug: 'neon-tide' },
			form: null,
			data: {
				viewer: null,
				pendingRequests: 0,
				meta: PAGE_META,
				project,
				details: null,
				managers: [],
				isManager: false,
				dj: Promise.resolve([account('did:plc:neon', 'neon.test'), account('did:plc:tide', 'tide.test')]),
				profileUrl: 'https://localnetwork.computer/projects/neon-tide',
				epks: Promise.resolve([])
			}
		});

		const handle = page.getByRole('link', { name: /neon\.test/ });
		await expect.element(handle).toBeInTheDocument();
		expect(face(handle.element())).toBe('Onest Variable');
	});
});

describe('identifier fields', () => {
	const group: FlagGroupView = { rkey: '3lzy2ji4nms2z', name: 'Beta', description: null, members: [], flags: [] };

	const flag: FlagView = {
		key: 'parityCanary',
		description: 'Gates nothing.',
		type: 'ops',
		showsOn: [],
		enabled: true,
		signedOut: false,
		everyone: false,
		percentage: 0,
		groups: [],
		accounts: [],
		updatedAt: null,
		readyToRemove: false
	};

	const layout = { viewer: ada, pendingRequests: 0, meta: PAGE_META };

	it.each([
		[
			"a flag's accounts",
			() =>
				render(FlagPage, {
					params: { key: flag.key },
					form: null,
					data: { ...layout, grants: ['flags'], flag, groups: [] }
				})
		],
		[
			"a new group's members",
			() => render(FlagGroupsPage, { params: {}, form: null, data: { ...layout, groups: [group] } })
		],
		[
			"a group's members",
			() => render(FlagGroupPage, { params: { rkey: group.rkey }, form: null, data: { ...layout, group } })
		]
	])('set %s in the data face', async (_, show) => {
		await show();

		const field = page.getByRole('textbox', { name: /Accounts|Members/ });

		await expect.element(field).toBeInTheDocument();
		expect(face(field.element())).toBe('JetBrains Mono Variable');
	});
});
