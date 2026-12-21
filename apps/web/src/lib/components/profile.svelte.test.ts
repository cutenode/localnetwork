import { page } from 'vitest/browser';
import type { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { DEMO_DJ_PROFILE, DEMO_DJ_SETS } from '../../../scripts/seed-data.ts';
import { neonPlaying } from '#lib/testing/profiles.ts';
import { djProfileSchema, djSetSchema } from '#lib/dj-schema.ts';
import type { PerformerSection, Viewer } from '#lib/types.ts';
import DjSets from './DjSets.svelte';
import DjStats from './DjStats.svelte';
import DjTrackLists from './DjTrackLists.svelte';
import ManageLink from './ManageLink.svelte';
import PerformerFacts from './PerformerFacts.svelte';

const profile: PerformerSection = { genres: ['techno'] };

describe('DjStats', () => {
	it('shows only the sections a profile has', async () => {
		await render(DjStats, {
			profile: djProfileSchema.parse({ generatedAt: '2026-10-01T00:00:00Z', era: { medianYear: 2018 } })
		});

		await expect.element(page.getByText('Half the library came out by then', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('Sets on file')).not.toBeInTheDocument();
		await expect.element(page.getByText('Library')).not.toBeInTheDocument();
		await expect.element(page.getByText('Players')).not.toBeInTheDocument();
		await expect.element(page.getByText('Energy')).not.toBeInTheDocument();
		await expect.element(page.getByRole('region', { name: 'Genres in their library' })).not.toBeInTheDocument();
	});

	it('shows every section locallibrary publishes when they are there', async () => {
		await render(DjStats, { profile: djProfileSchema.parse(DEMO_DJ_PROFILE) });

		await expect.element(page.getByText('Sets on file')).toBeInTheDocument();
		await expect.element(page.getByText('3,000+', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('tracks, in 48 playlists', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('CDJ-3000', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('DJM-A9', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByRole('region', { name: 'Energy' })).toBeInTheDocument();
		await expect.element(page.getByRole('region', { name: 'Genres in their library' })).toBeInTheDocument();
		await expect.element(page.getByRole('region', { name: 'Artists in their library' })).toBeInTheDocument();
		await expect
			.element(page.getByText('Half the library came out by then; 35% are from the last two years'))
			.toBeInTheDocument();
	});

	it('shows nothing of the sections an older record still carries', async () => {
		await render(DjStats, {
			profile: djProfileSchema.parse({
				generatedAt: '2026-10-01T00:00:00Z',
				headline: 'Dub techno, slow and deep',
				tempo: { low: 120, high: 124, median: 122 },
				signature: [{ title: 'Night Bus' }]
			})
		});

		await expect.element(page.getByText('Dub techno, slow and deep')).not.toBeInTheDocument();
		await expect.element(page.getByText(/BPM/)).not.toBeInTheDocument();
		await expect.element(page.getByText('Night Bus')).not.toBeInTheDocument();
		await expect.element(page.getByText(/^From locallibrary, updated/)).toBeInTheDocument();
	});

	it('leaves out the parts of a section that are missing', async () => {
		await render(DjStats, {
			profile: djProfileSchema.parse({
				generatedAt: '2026-10-01T00:00:00Z',
				precision: 'exact',
				sets: { since: 2019 },
				energy: { high: 20, mid: 50, low: 30 },
				library: { tracks: { count: 812 } }
			})
		});

		await expect.element(page.getByText('–', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('since 2019')).toBeInTheDocument();
		await expect.element(page.getByText('tracks', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('Mid 50%')).toBeInTheDocument();
	});

	it('shows a dash for a library size they keep to themselves', async () => {
		await render(DjStats, {
			profile: djProfileSchema.parse({
				generatedAt: '2026-10-01T00:00:00Z',
				precision: 'exact',
				library: { playlists: { count: 3 } }
			})
		});

		await expect.element(page.getByText('–', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('tracks, in 3 playlists', { exact: true })).toBeInTheDocument();
	});

	it('links the tool its numbers come from', async () => {
		await render(DjStats, { profile: djProfileSchema.parse(DEMO_DJ_PROFILE) });

		await expect
			.element(page.getByRole('link', { name: 'locallibrary' }))
			.toHaveAttribute('href', '/tools/locallibrary');
	});
});

describe('DjTrackLists', () => {
	const [{ picks, playlists }] = neonPlaying({ lists: true });

	it('shows Picks in full and each shared playlist, newest first, a hidden track as Unreleased with nothing else', async () => {
		await render(DjTrackLists, { picks, playlists });

		const shown = page.getByRole('region', { name: 'Picks' });
		await expect.element(shown.getByText('4 tracks · updated Oct 2, 2026')).toBeInTheDocument();
		expect(
			shown
				.getByRole('listitem')
				.elements()
				.map((row) => row.textContent?.replace(/\s+/g, ' ').trim())
		).toEqual([
			'1 Copper Wire Ava Lind 130 7A',
			'2 Field Notes Mira Okonkwo, Ferrule 127 9A',
			'3 Unreleased',
			'4 Night Bus Ferrule 124 8A'
		]);
		expect(
			page
				.getByRole('region', { name: 'Shared playlists' })
				.getByText(/ tracks · shared /)
				.elements()
				.map((line) => line.textContent)
		).toEqual(['4 tracks · shared Sep 28, 2026', '3 tracks · shared Sep 20, 2026']);
	});

	it('leaves out what the DJ publishes none of', async () => {
		const screen = await render(DjTrackLists, { picks: null, playlists: playlists.slice(1) });

		await expect.element(page.getByRole('region', { name: 'Picks' })).not.toBeInTheDocument();
		await expect.element(page.getByText('Warm-up')).toBeInTheDocument();

		await screen.rerender({ picks: { ...picks!, tracks: picks!.tracks.slice(0, 1) }, playlists: [] });
		await expect.element(page.getByText('1 track · updated Oct 2, 2026')).toBeInTheDocument();
		await expect.element(page.getByRole('region', { name: 'Shared playlists' })).not.toBeInTheDocument();
	});
});

describe('DjSets', () => {
	const set = (value: z.input<typeof djSetSchema>, uri: string) => ({ ...djSetSchema.parse(value), uri });

	it('names a set by where it was when it has no title, and keeps to the limit', async () => {
		await render(DjSets, {
			sets: [
				set(
					{ date: '2026-09-26', venue: 'Halle Nord', tracks: [{ trackName: 'Night Bus', startSeconds: 65 }] },
					'at://a'
				),
				set({ date: '2026-09-12', tracks: [{ unidentified: true }] }, 'at://b'),
				set(DEMO_DJ_SETS[0], 'at://c')
			],
			limit: 2
		});

		await expect.element(page.getByText('Halle Nord', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('Untitled set')).toBeInTheDocument();
		await expect.element(page.getByText('1:05')).toBeInTheDocument();
		await expect.element(page.getByText('Unreleased')).toBeInTheDocument();
		await expect.element(page.getByText('Tidal Hours', { exact: true })).not.toBeInTheDocument();
	});

	it('labels each set by its kind', async () => {
		await render(DjSets, {
			sets: [
				set({ date: '2026-09-26', kind: 'club', tracks: [] }, 'at://a'),
				set({ date: '2026-09-12', kind: 'mix', tracks: [] }, 'at://b')
			]
		});

		await expect.element(page.getByText('Club', { exact: true })).toBeInTheDocument();
		await expect.element(page.getByText('Studio', { exact: true })).toBeInTheDocument();
	});
});

describe('PerformerFacts', () => {
	it('lists only the facts on file', async () => {
		await render(PerformerFacts, { performer: { ...profile, travel: { radiusKm: 0 }, capacity: { max: 300 } } });

		await expect.element(page.getByText('Local only')).toBeInTheDocument();
		await expect.element(page.getByText('0–300 people')).toBeInTheDocument();
		await expect.element(page.getByText('Fee')).not.toBeInTheDocument();
	});

	it('lists every fee level, led by what it covers', async () => {
		await render(PerformerFacts, {
			performer: {
				...profile,
				fees: [{ label: 'Club nights', tier: 'established' }, { tier: 'community' }]
			}
		});

		await expect.element(page.getByRole('term')).toHaveTextContent('Fees');
		expect(
			page
				.getByRole('definition')
				.elements()
				.map((line) => line.textContent)
		).toEqual(['Club nights: Established', 'Community']);
	});

	it('shows one fee level as a fee', async () => {
		await render(PerformerFacts, { performer: { ...profile, fees: [{ tier: 'emerging' }] } });

		await expect.element(page.getByRole('term')).toHaveTextContent('Fee');
		await expect.element(page.getByRole('definition')).toHaveTextContent('Emerging');
	});

	it('fills an open end of a range, and adds travel notes under travel', async () => {
		await render(PerformerFacts, {
			performer: {
				formats: ['vinyl', 'cdj'],
				setLength: { minMinutes: 120 },
				capacity: { min: 200 },
				travel: { radiusKm: 600, international: true, notes: 'Flights from BER' }
			}
		});

		expect(
			page
				.getByRole('definition')
				.elements()
				.map((line) => line.textContent)
		).toEqual(['Vinyl, CDJs / USB', '120–? minutes', '200–any people', 'International', 'Flights from BER']);
	});

	it('names how far someone travels', async () => {
		await render(PerformerFacts, { performer: { travel: { radiusKm: 600 } } });
		await expect.element(page.getByRole('definition')).toHaveTextContent('Up to 600 km');
	});

	it('leaves out the list when there is nothing to show', async () => {
		await render(PerformerFacts, { performer: profile });

		expect(page.getByRole('term').elements()).toHaveLength(0);
	});

	it("reads a DJ's performer section, which has only the fields they filled in", async () => {
		await render(PerformerFacts, { performer: { setTypes: ['closing'], activeSince: 2016 } });

		await expect.element(page.getByText('Closing')).toBeInTheDocument();
		await expect.element(page.getByText('2016')).toBeInTheDocument();
		await expect.element(page.getByText('Fee')).not.toBeInTheDocument();
	});
});

describe('ManageLink', () => {
	it('shows staff nothing on a page that is not a profile', async () => {
		const staff: Viewer = {
			did: 'did:plc:ada',
			handle: 'ada.test',
			roles: ['admin'],
			isAdmin: true,
			isStaff: true,
			spacesCapable: true
		};

		await render(ManageLink, { viewer: staff });

		expect(page.getByRole('link').elements()).toHaveLength(0);
	});
});
