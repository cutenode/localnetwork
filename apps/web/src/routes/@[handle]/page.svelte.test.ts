import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import PerformerCard from '#lib/components/PerformerCard.svelte';
import type { DjActivity } from '#lib/dj.ts';
import { NEON, neonPlaying, neonProfile as view } from '#lib/testing/profiles.ts';
import type { FollowState, ProfileView, Viewer } from '#lib/types.ts';
import Page from './+page.svelte';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { sharedPost, shareLink } from '#lib/testing/share.ts';
import { ADDRESS } from '#lib/places.ts';
import { emWidth } from '#lib/og/fit.ts';

const withMixes = view({
	performer: { mixes: [{ title: 'Warehouse Hours', url: 'https://soundcloud.com/neon/warehouse' }] }
});

type Extras = {
	dj?: DjActivity[];
	follow?: Promise<FollowState | null>;
	pronouns?: string | null;
	bookable?: boolean;
	saved?: boolean | null;
};

/**
 * The page's data for `profile` (null for an account without one, shown as `name`), as `viewer`, with their pronouns
 * and what streams in: their DJ records and their followers when they can be followed. `bookable` is a DJ Find DJs
 * lists, and `saved` whether they're in the viewer's planner (null when the viewer can't save them).
 */
const pageData = (
	profile: ProfileView | null,
	viewer: Viewer | null = null,
	name = profile?.record.basics.name ?? '',
	{ dj = [], follow, pronouns = null, bookable = false, saved = null }: Extras = {}
) => ({
	viewer,
	pendingRequests: 0,
	profile,
	name,
	nameEm: emWidth(name),
	pronouns,
	account: { did: NEON, handle: 'neon.test' },
	bookable,
	meta: PAGE_META,
	dj: Promise.resolve(dj),
	sets: undefined,
	pressKits: Promise.resolve([]),
	shows: Promise.resolve([]),
	follow,
	saved,
	Editor: null
});

/** Renders the page with pageData's arguments, and the result of a form posted to it. */
const open = (
	profile: ProfileView | null,
	viewer?: Viewer | null,
	name?: string,
	extras?: Extras,
	form: { error: string; values: undefined; reauth: boolean } | null = null
) => render(Page, { params: { handle: 'neon.test' }, data: pageData(profile, viewer, name, extras), form });

const fan: Viewer = {
	did: 'did:plc:fan',
	handle: 'fan.test',
	roles: [],
	isAdmin: false,
	isStaff: false,
	spacesCapable: true
};

it("shows a DJ's details", async () => {
	await open(
		view({
			basics: {
				name: 'Neon Tide',
				bio: 'Warehouse techno.',
				pronouns: 'they/them',
				location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' },
				links: [{ kind: 'website', url: 'https://neon.example/' }]
			},
			performer: { tagline: 'Four hours of rolling techno', genres: ['techno'], setTypes: ['closing'] },
			promoter: { cities: [{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }] }
		}),
		null,
		undefined,
		{ pronouns: 'she/her' }
	);

	await expect.element(page.getByRole('heading', { level: 1, name: 'Neon Tide' })).toBeInTheDocument();
	await expect.element(page.getByText('Four hours of rolling techno')).toBeInTheDocument();
	await expect.element(page.getByText('@neon.test')).toBeInTheDocument();
	await expect.element(page.getByText('Berlin, DE')).toBeInTheDocument();
	// The pronouns the loader picked (see personName), not the ones the profile kept before.
	await expect.element(page.getByText('she/her')).toBeInTheDocument();
	await expect.element(page.getByText('they/them')).not.toBeInTheDocument();
	await expect.element(page.getByRole('link', { name: 'techno' })).toHaveAttribute('href', '/djs?genres=techno');
	await expect.element(page.getByText('Closing')).toBeInTheDocument();
	await expect.element(page.getByText('Leipzig, DE')).toBeInTheDocument();
	await expect.element(page.getByRole('link', { name: 'Website' })).toHaveAttribute('href', 'https://neon.example/');
	await expect.element(page.getByRole('link', { name: 'Manage' })).not.toBeInTheDocument();
});

it('heads a DJ with an alias by it, and names them under it', async () => {
	await open(view({ basics: { name: 'Neon Tide' }, alias: 'Zephyr' }), null, 'Zephyr');

	await expect.element(page.getByRole('heading', { level: 1, name: 'Zephyr' })).toBeInTheDocument();
	await expect.element(page.getByText('Neon Tide', { exact: true })).toBeInTheDocument();
});

it('puts Booking before the tabs, so a phone shows the booking facts first', async () => {
	await open(
		view({ basics: { name: 'Neon Tide', bio: 'Warehouse techno.' }, performer: { setTypes: ['closing'] } }),
		null,
		undefined,
		{
			dj: neonPlaying()
		}
	);

	const glance = page.getByRole('heading', { name: 'Booking' }).element();
	const tabs = page.getByRole('tablist').element();

	expect(glance.compareDocumentPosition(tabs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('leaves out sections that are off or empty, and offers its owner a way to change it', async () => {
	await open(view({ performer: {} }), {
		did: NEON,
		handle: 'neon.test',
		roles: [],
		isAdmin: false,
		isStaff: false,
		spacesCapable: true
	});

	await expect.element(page.getByRole('heading', { level: 1, name: 'Neon Tide' })).toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'Booking' })).not.toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'About' })).not.toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'Books shows in' })).not.toBeInTheDocument();
	// Manage is in the menu beside the page's buttons.
	await page.getByLabelText('More').click();
	await expect.element(page.getByRole('link', { name: 'Manage' })).toHaveAttribute('href', '/@me?edit');
});

it("links locallibrary from a DJ's profile only", async () => {
	await open(view({}));

	await expect.element(page.getByRole('heading', { name: 'On the AT Protocol' })).toBeInTheDocument();
	await expect.element(page.getByRole('link', { name: 'Get locallibrary' })).not.toBeInTheDocument();
});

it("leaves out the cities a promoter books in when none is a place it can name, like another app's kind", async () => {
	const elsewhere = { $type: 'app.example.place', locality: 'Leipzig', country: 'DE' };
	await open(view({ promoter: { cities: [elsewhere] } }), null);

	await expect.element(page.getByRole('heading', { level: 1, name: 'Neon Tide' })).toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'Books shows in' })).not.toBeInTheDocument();
});

it("makes only web addresses clickable, since people write their profiles' links themselves", async () => {
	const evil = 'javascript:alert(document.domain)';

	await open(
		view({
			basics: {
				name: 'Neon Tide',
				links: [
					{ kind: 'website', url: evil },
					{ kind: 'bandcamp', url: 'https://neon.example/' }
				]
			},
			performer: { mixes: [{ title: 'Trap', url: evil }] }
		})
	);

	await expect.element(page.getByRole('link', { name: 'Bandcamp' })).toHaveAttribute('href', 'https://neon.example/');
	await expect.element(page.getByText('Trap')).toBeInTheDocument();
	expect(document.querySelectorAll('a[href^="javascript:"]')).toHaveLength(0);
});

it('shares the profile on Bluesky, in the row with Follow', async () => {
	await open(view({}));

	await expect.element(shareLink()).toBeVisible();
	expect(sharedPost()).toBe(`${PAGE_META.title}\n${PAGE_META.url}`);
	expect(document.getElementById('follow')?.contains(shareLink().element())).toBe(true);
});

it("gives an account without a profile its name and a line saying it hasn't set one up", async () => {
	await open(null, null, 'Neon');

	await expect.element(page.getByRole('heading', { level: 1, name: 'Neon' })).toBeInTheDocument();
	await expect.element(page.getByText('@neon.test')).toBeInTheDocument();
	await expect.element(page.getByText("Hasn't set up a profile yet.")).toBeInTheDocument();
	await expect.element(page.getByRole('heading', { name: 'On the AT Protocol' })).not.toBeInTheDocument();
});

it('shows a profile with one section as that section, without tabs', async () => {
	await open(view({ basics: { name: 'Neon Tide', bio: 'Warehouse techno.' } }));

	await expect.element(page.getByRole('heading', { name: 'About' })).toBeInTheDocument();
	await expect.element(page.getByText('Warehouse techno.')).toBeInTheDocument();
	await expect.element(page.getByRole('tablist')).not.toBeInTheDocument();
});

it("shows what they're looking for and their highlights under About", async () => {
	await open(
		view({ performer: { lookingFor: 'Sunday closing slots', highlights: ['Four-year residency at Halle Nord'] } })
	);

	await expect.element(page.getByRole('heading', { name: 'About' })).toBeInTheDocument();
	await expect.element(page.getByText('Sunday closing slots')).toBeInTheDocument();
	await expect.element(page.getByRole('listitem').getByText('Four-year residency at Halle Nord')).toBeInTheDocument();
});

it('says when a profile has nothing to show yet, and shows nothing more for an account without one', async () => {
	const { unmount } = await open(view({ performer: {} }));

	await expect.element(page.getByText('Nothing on this profile yet')).toBeInTheDocument();
	await unmount();

	await open(null, null, 'Neon');
	await expect.element(page.getByText("Hasn't set up a profile yet.")).toBeInTheDocument();
	await expect.element(page.getByText('Nothing on this profile yet')).not.toBeInTheDocument();
});

it('gives each section with something in it a tab, opening the first', async () => {
	await open(withMixes, null, undefined, { dj: neonPlaying() });

	expect(
		page
			.getByRole('tab')
			.elements()
			.map((tab) => tab.textContent)
	).toEqual(['Mixes', 'Sets']);
	await expect.element(page.getByRole('tab', { name: 'Mixes' })).toHaveAttribute('aria-selected', 'true');
	await expect
		.element(page.getByRole('tabpanel', { name: 'Mixes' }).getByText('Warehouse Hours', { exact: true }))
		.toBeInTheDocument();
	await expect.element(page.getByRole('tab', { name: 'Sets' })).toHaveAttribute('href', '?tab=sets');
});

it('offers an inquiry to a listed DJ, or sign-in to send one, but not on their own page or an unlisted one', async () => {
	const dj = view({ performer: { genres: ['techno'] } });

	const pat: Viewer = {
		did: 'did:plc:pat',
		handle: 'pat.test',
		roles: [],
		isAdmin: false,
		isStaff: false,
		spacesCapable: true
	};

	const inquiry = page.getByRole('link', { name: 'Send inquiry' });

	const signIn = page.getByRole('link', { name: 'Sign in to book' });

	let shown = await open(dj, pat, undefined, { bookable: true });
	await expect
		.element(inquiry)
		.toHaveAttribute('href', `/dashboard/bookings/new?performer=${encodeURIComponent(dj.uri)}`);
	await shown.unmount();

	shown = await open(dj, null, undefined, { bookable: true });
	await expect.element(signIn).toHaveAttribute('href', '/login?next=%2F%40neon.test');
	await shown.unmount();

	shown = await open(dj, { ...pat, did: NEON, handle: 'neon.test' }, undefined, { bookable: true });
	await page.getByLabelText('More').click();
	await expect.element(page.getByRole('link', { name: 'Manage' })).toBeInTheDocument();
	await expect.element(inquiry).not.toBeInTheDocument();
	await shown.unmount();

	await open(dj, pat);
	await expect.element(page.getByRole('heading', { level: 1, name: 'Neon Tide' })).toBeInTheDocument();
	await expect.element(inquiry).not.toBeInTheDocument();
	await expect.element(signIn).not.toBeInTheDocument();
});

it('offers Save to a planner on a DJ it can be saved to, and says when it already is', async () => {
	const dj = view({ performer: { genres: ['techno'] } });
	const save = page.getByRole('button', { name: 'Save to your planner' });
	const saved = page.getByRole('button', { name: 'Saved to your planner' });

	// Save is in the menu beside the page's buttons.
	let shown = await open(dj, fan, undefined, { saved: false });
	await page.getByLabelText('More').click();
	await expect.element(save).toBeInTheDocument();
	await shown.unmount();

	shown = await open(dj, fan, undefined, { saved: true });
	await page.getByLabelText('More').click();
	await expect.element(saved).toBeInTheDocument();
	await shown.unmount();

	await open(dj, fan);
	await expect.element(save).not.toBeInTheDocument();
	await expect.element(saved).not.toBeInTheDocument();
});

it('shows the follower count, and links to sign-in to follow when signed out', async () => {
	const profile = view({});

	const { rerender } = await open(profile, null, undefined, {
		follow: Promise.resolve({ followers: 3, following: false })
	});

	await expect
		.element(page.getByRole('link', { name: 'Follow 3 followers' }))
		.toHaveAttribute('href', '/login?next=%2F%40neon.test%23follow');

	await rerender({
		data: pageData(profile, fan, undefined, { follow: Promise.resolve({ followers: 4, following: true }) })
	});
	await expect
		.element(page.getByRole('button', { name: 'Following 4 followers' }))
		.toHaveAttribute('aria-pressed', 'true');
	await rerender({
		data: pageData(profile, fan, undefined, { follow: Promise.resolve({ followers: 3, following: false }) })
	});
	await expect
		.element(page.getByRole('button', { name: 'Follow 3 followers' }))
		.toHaveAttribute('aria-pressed', 'false');
});

it('offers no Follow to an account without a profile', async () => {
	await open(null, null, '@neon.test');

	await expect.element(page.getByRole('heading', { level: 1, name: '@neon.test' })).toBeInTheDocument();
	await expect.element(page.getByText(/^Follow/)).not.toBeInTheDocument();
});

it('offers to sign in again when following needs a permission the session lacks', async () => {
	await open(
		view({}),
		fan,
		undefined,
		{ follow: Promise.resolve({ followers: 0, following: false }) },
		{
			error: 'Sign in again to follow DJs',
			values: undefined,
			reauth: true
		}
	);

	await expect.element(page.getByText('Sign in again to follow DJs.', { exact: false })).toBeInTheDocument();
	const again = page.getByRole('button', { name: 'Sign in again' });
	expect(new FormData(again.element().closest('form')!).get('handle')).toBe('did:plc:fan');
});

it("says why following didn't work", async () => {
	await open(
		view({}),
		fan,
		undefined,
		{ follow: Promise.resolve({ followers: 0, following: false }) },
		{
			error: "Following isn't available right now. Try again in a minute.",
			values: undefined,
			reauth: false
		}
	);

	await expect
		.element(page.getByRole('alert'))
		.toHaveTextContent("Following isn't available right now. Try again in a minute.");
});

it("names its header, photo and name as a DJ's card does, so the card opens into the page", async () => {
	const photo = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"/>';
	const profile = { ...view({}), avatarUrl: photo };

	const names = (scope: HTMLElement) =>
		[scope.querySelector('img'), scope.querySelector('h1, h3')].map(
			(element) => element && getComputedStyle(element).viewTransitionName
		);

	const card = await render(PerformerCard, {
		performer: {
			uri: profile.uri,
			href: '/@neon.test',
			name: 'Neon Tide',
			avatarUrl: photo,
			kind: 'Solo DJ',
			place: null,
			distanceKm: null,
			genres: [],
			fee: '',
			inquiries: false
		}
	});

	const onCard = names(card.container);
	const box = getComputedStyle(card.container.querySelector('article')!).viewTransitionName;

	await card.unmount();
	const { container } = await open(profile);

	const header = [...container.querySelectorAll('div')].find(
		(element) => getComputedStyle(element).viewTransitionName === box
	);

	expect(names(container)).toEqual(onCard);
	expect(new Set([...onCard, box]).size).toBe(3);
	expect([...onCard, box]).not.toContain('none');
	// The box the card opens into is the header with the name in it.
	expect(header?.contains(container.querySelector('h1'))).toBe(true);
});
