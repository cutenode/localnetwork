<script module lang="ts">
	import { ADDRESS } from '#lib/places.ts';
	import { defineMeta } from '@storybook/sveltekit';
	import type { ActionResult } from '$app/forms';
	import { expect, userEvent, waitFor, within } from 'storybook/test';
	import { draftKey } from '#lib/form-draft.page-only.svelte.ts';
	import { fakeEnhance } from '#lib/testing/fake-enhance.ts';
	import type { FindDjsStanding } from '#lib/find-djs.ts';
	import { NEON, neonProfile } from '#lib/testing/profiles.ts';
	import { emWidth } from '#lib/og/fit.ts';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { djLink, showOf } from '#lib/testing/shows.ts';
	import type { FollowState, Viewer } from '#lib/types.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import Layout from '../+layout.svelte';
	import Page from './+page.svelte';
	import ProfileEditor from './ProfileEditor.svelte';
	import { page as pageState } from '$app/state';

	/** A person's profile, with its Follow button in each state a visitor can find it in, and Send inquiry on a listed DJ's. */
	const { Story } = defineMeta({
		title: 'Patterns/Profile page',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			pageState.url = new URL('https://localnetwork.computer/@neon.test');
		}
	});

	const fan: Viewer = { did: 'did:plc:fan', handle: 'fan.test', roles: [], isAdmin: false, isStaff: false, spacesCapable: true };

	const owner: Viewer = { ...fan, did: NEON, handle: 'neon.test' };

	const profile = neonProfile({
		basics: { name: 'Neon Tide', location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' }, pronouns: 'they/them' },
		performer: { tagline: 'Four hours of rolling techno', genres: ['techno', 'electro'] }
	});

	/**
	 * Neon's page as `viewer` sees it, with `follow` streaming in (undefined when there's no Follow), and `bookable` when
	 * staff list them in Find DJs and they take inquiries. `saved` is whether they're in the viewer's planner, null when
	 * the viewer can't save them.
	 */
	const data = (viewer: Viewer | null, follow?: Promise<FollowState | null>, bookable = false, saved: boolean | null = null) => ({
		viewer,
		pendingRequests: 0,
		profile,
		name: 'Neon Tide',
		nameEm: emWidth('Neon Tide'),
		pronouns: 'they/them',
		account: { did: NEON, handle: 'neon.test' },
		bookable,
		meta: PAGE_META,
		dj: Promise.resolve([]),
		sets: undefined,
		pressKits: Promise.resolve([CLUBS_KIT]),
		shows: Promise.resolve([showOf('3kshow', djLink(NEON, 'neon.test', 'Neon Tide'))]),
		follow,
		saved,
		Editor: null
	});

	/** Where Neon stands with Find DJs: listed. */
	const LISTED: FindDjsStanding = { listedAt: '2026-10-30T00:00:00Z', request: null };

	/** Neon's own page, listed in Find DJs, with the editor open when `editing`. */
	const owned = (editing: boolean) => ({
		...data(owner, undefined, true),
		subject: { kind: 'profile' as const, uri: profile.uri },
		can: ['page.edit'] satisfies ['page.edit'],
		role: 'owner' as const,
		editing,
		version: profile.cid,
		signedOut: false,
		listable: true,
		// Only editing loads it with the page; viewing, the menu asks for it.
		findDjs: editing ? LISTED : null,
		editor: editing
			? {
					values: { name: 'Neon Tide', tagline: 'Four hours of rolling techno', genres: 'techno, electro', city: 'Berlin', country: 'DE' },
					pronouns: 'they/them',
					pronounsEdit: 'allow' as const,
					sectionsOn: { performer: true, promoter: false },
					geocoder: false,
					sets: Promise.resolve([])
				}
			: null,
		Editor: ProfileEditor
	});

	/** Neon editing, with a server that gives `answer` to a save, or no answer yet without one. */
	const answering = (answer?: ActionResult) => ({
		...owned(true),
		Editor: ((internals, props) => ProfileEditor(internals, { ...props, enhance: fakeEnhance(() => answer) })) satisfies typeof ProfileEditor
	});

	/** Changes Neon's bio and presses Save, once the editor is ready (Save waits for a change). */
	const saveBio = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const canvas = within(canvasElement);
		const save = canvas.getByRole('button', { name: 'Save' });
		await waitFor(() => expect(save).toBeDisabled());
		await userEvent.type(canvas.getByRole('textbox', { name: 'Bio' }), 'Rolling techno, mostly records');
		await userEvent.click(save);
	};

	/** What saving typed into the editor keeps in this browser, gone after the story so the next starts clean. */
	const dropDraft = () => () => localStorage.removeItem(draftKey(owner, `edit:${profile.uri}`)!);

	/** Neon's own page while asking to be listed in Find DJs: on, but not listed or asked yet, as the menu hears when it opens. */
	const unlisted = () => ({
		...owned(false),
		bookable: false,
		Editor: ((internals, props) => ProfileEditor(internals, { ...props, fetchStanding: async () => ({ listedAt: null, request: null }) })) satisfies typeof ProfileEditor
	});

	/** Neon's one published press kit, as the Press kits tab lists it. */
	const CLUBS_KIT = {
		uri: `at://did:plc:root/computer.localnetwork.epk/3kclubs`,
		href: '/@neon.test/press-kits/3kclubs',
		title: 'Clubs',
		headline: 'Rolling, hypnotic techno for late rooms',
		access: 'Promoters ask, you decide',
		updatedAt: '2026-10-20T12:00:00Z'
	};

	const followState = (followers: number, following = false) => Promise.resolve({ followers, following });

	/** Neon's page once they play as Nightshift, which heads it and names their cards. */
	const aliased = { ...data(fan, followState(13)), profile: neonProfile({ ...profile.record, alias: 'Nightshift' }), name: 'Nightshift', nameEm: emWidth('Nightshift') };

	/** A profile at the long end of everything: a long name and tagline, and the most genres a profile can have. */
	const long = {
		...data(fan, followState(48230), true),
		name: 'The Hypnotic Frequency Collective',
		nameEm: emWidth('The Hypnotic Frequency Collective'),
		profile: neonProfile({
			...profile.record,
			basics: { ...profile.record.basics, name: 'The Hypnotic Frequency Collective' },
			performer: {
				tagline: 'Long, patient sets of deep, hypnotic and dubby techno, from warm-up to the last record at sunrise',
				genres: ['techno', 'hypnotic techno', 'dub techno', 'electro', 'ambient', 'deep house', 'minimal', 'acid', 'breakbeat', 'IDM', 'leftfield', 'drum and bass']
			}
		})
	};

	/** A name of middling length in wide letters, which fits on one line on a phone at a little under the largest size. */
	const middling = {
		...data(null, followState(1204)),
		name: 'Ada Lovelace',
		nameEm: emWidth('Ada Lovelace'),
		profile: neonProfile({ ...profile.record, basics: { ...profile.record.basics, name: 'Ada Lovelace' } })
	};

	/** Neon with a tagline near the 140 a profile can have: more than two lines beside a phone's picture. */
	const longTagline = {
		...data(null, followState(1204)),
		profile: neonProfile({
			...profile.record,
			performer: {
				...profile.record.performer,
				tagline: 'Long, patient sets of deep, hypnotic and dubby techno, from warm-up to the last record at sunrise, in rooms that let a night run long.'
			}
		})
	};

	/** Neon's page with the booking facts a promoter checks first, which lead the page on a phone. */
	const withFacts = {
		...data(fan, followState(13), true),
		profile: neonProfile({
			...profile.record,
			performer: {
				...profile.record.performer,
				setTypes: ['peak', 'closing'],
				fees: [{ tier: 'established', label: 'Club nights' }],
				setLength: { minMinutes: 120, maxMinutes: 240 },
				travel: { radiusKm: 600, international: true }
			}
		})
	};
</script>

{#snippet page(pageData: ReturnType<typeof data> | ReturnType<typeof owned>, form: { error: string; values?: Record<string, string>; reauth: boolean } | null = null)}
	<Layout data={{ viewer: pageData.viewer, pendingRequests: 0 }} params={{}}>
		<Page data={pageData} params={{ handle: 'neon.test' }} {form} />
	</Layout>
{/snippet}

<Story
	name="Signed out"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(await canvas.findByRole('link', { name: 'Follow 1.2K followers' })).toHaveAttribute('href', '/login?next=%2F%40neon.test%23follow');
	}}
>
	{@render page(data(null, followState(1204)))}
</Story>

<Story name="Signed out on a phone" asChild globals={phone}>{@render page(data(null, followState(1204)))}</Story>

<Story
	name="Following"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(await canvas.findByRole('button', { name: 'Following 13 followers' })).toHaveAttribute('aria-pressed', 'true');
	}}
>
	{@render page(data(fan, followState(13, true)))}
</Story>

<Story name="Following on a phone" asChild globals={phone}>{@render page(data(fan, followState(13, true)))}</Story>

<Story name="Followers loading" asChild>{@render page(data(fan, new Promise<never>(() => {})))}</Story>

<Story name="Directory offline" asChild>{@render page(data(fan, Promise.resolve(null)))}</Story>

<Story
	name="Listed DJ"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('link', { name: 'Send inquiry' })).toHaveAttribute('href', `/dashboard/bookings/new?performer=${encodeURIComponent(profile.uri)}`);
	}}
>
	{@render page(data(fan, followState(13), true))}
</Story>

<Story name="Listed DJ on a phone" asChild globals={phone}>{@render page(data(fan, followState(13), true))}</Story>

<Story name="DJ with an alias" asChild>{@render page(aliased)}</Story>

<Story name="DJ with an alias on a phone" asChild globals={phone}>{@render page(aliased)}</Story>

<Story
	name="Booking facts first on a phone"
	asChild
	globals={phone}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		const glance = canvas.getByRole('heading', { name: 'Booking' });
		// The tabs join once what streams in (sets, press kits, shows) arrives, after the first render.
		const tabs = await canvas.findByRole('tablist');
		// On a phone the facts a promoter books on come before everything under the tabs.
		await expect(glance.getBoundingClientRect().top).toBeLessThan(tabs.getBoundingClientRect().top);
	}}
>
	{@render page(withFacts)}
</Story>

<Story name="Booking facts beside the tabs on a wide screen" asChild>{@render page(withFacts)}</Story>

<Story
	name="Listed DJ, saved to the planner"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		// Save is in the menu beside Send inquiry, with anything else the page can do.
		await userEvent.click(canvas.getByLabelText('More'));
		await expect(canvas.getByRole('button', { name: 'Saved to your planner' })).toBeVisible();
	}}
>
	{@render page(data(fan, followState(13), true, true))}
</Story>

<!-- desktop-only: one row of genres is a laptop's; the phone story after it checks the two rows a phone gets. -->
<Story
	name="Long name, tagline and genres"
	asChild
	tags={['desktop-only']}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		// The name keeps to one line beside the picture, and the genres to one row, then a chip for the rest.
		await expect(await canvas.findByRole('button', { name: '+7 genres' })).toBeVisible();
		await expect(canvas.queryByRole('link', { name: 'drum and bass' })).toBeNull();
	}}
>
	{@render page(long)}
</Story>

<Story
	name="Long name, tagline and genres on a phone"
	asChild
	globals={phone}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		// On a phone the genres get two rows; the chip after them shows the rest, and focus moves to the first it showed.
		await userEvent.click(await canvas.findByRole('button', { name: '+6 genres' }));
		await expect(canvas.getByRole('link', { name: 'drum and bass' })).toBeVisible();
		await expect(canvas.getByRole('link', { name: 'minimal' })).toHaveFocus();
	}}
>
	{@render page(long)}
</Story>

<Story
	name="Middling name on a phone"
	asChild
	globals={phone}
	play={async ({ canvasElement }) => {
		const name = within(canvasElement).getByRole('heading', { level: 1, name: 'Ada Lovelace' });
		// Measured: fitName's size is on the name's own style.
		await waitFor(() => expect(name.style.fontSize).not.toBe(''));
		const fitted = name.getBoundingClientRect().height;
		const size = name.style.fontSize;
		// As the page draws it before it's measured, the name already takes the height it ends at, so nothing under it moves.
		name.style.fontSize = '';
		const first = name.getBoundingClientRect().height;
		name.style.fontSize = size;
		await expect(Math.abs(first - fitted)).toBeLessThan(2);
	}}
>
	{@render page(middling)}
</Story>

<Story
	name="Long tagline on a phone"
	asChild
	globals={phone}
	play={async ({ canvasElement }) => {
		const tagline = within(canvasElement).getByText(/^Long, patient sets/);
		// Too long for two lines beside the picture, it goes under it, all of it shown.
		await waitFor(() => expect(tagline.scrollHeight).toBeLessThanOrEqual(tagline.clientHeight));
	}}
>
	{@render page(longTagline)}
</Story>

<Story name="Listed DJ, saved, on a phone" asChild globals={phone}>{@render page(data(fan, followState(13), true, true))}</Story>

<Story
	name="Listed DJ, signed out"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('link', { name: 'Sign in to book' })).toHaveAttribute('href', '/login?next=%2F%40neon.test');
	}}
>
	{@render page(data(null, followState(1204), true))}
</Story>

<Story
	name="Unlisted DJ"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.queryByRole('link', { name: 'Send inquiry' })).toBeNull();
	}}
>
	{@render page(data(fan, followState(13)))}
</Story>

<Story
	name="Your own profile"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('link', { name: 'Edit' })).toHaveAttribute('href', '/@neon.test?edit');
		await expect(canvas.queryByRole('link', { name: 'Manage' })).toBeNull();
		await expect(canvas.queryByRole('button', { name: /^Follow/ })).toBeNull();
		await expect(canvas.queryByRole('link', { name: 'Send inquiry' })).toBeNull();
	}}
>
	{@render page(owned(false))}
</Story>

<Story
	name="Editing your profile"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('textbox', { name: 'Name (required)' })).toHaveValue('Neon Tide');
		await expect(canvas.getByRole('checkbox', { name: 'I play out as a DJ' })).toBeChecked();
	}}
>
	{@render page(owned(true))}
</Story>

<Story name="Editing your profile on a phone" asChild globals={phone}>{@render page(owned(true))}</Story>

<Story
	name="Saving your profile"
	asChild
	beforeEach={dropDraft}
	play={async (context) => {
		await saveBio(context);
		await expect(await within(context.canvasElement).findByText('Keep this page open for a moment')).toBeVisible();
	}}
>
	{@render page(answering())}
</Story>

<Story
	name="Someone else saved your profile"
	asChild
	beforeEach={dropDraft}
	play={async (context) => {
		await saveBio(context);
		const canvas = within(context.canvasElement);
		await expect(await canvas.findByText('Someone else saved')).toBeVisible();
		await expect(canvas.getByRole('radio', { name: /^Yours/ })).toBeChecked();
	}}
>
	{@render page(
		answering({
			type: 'failure',
			status: 409,
			location: '/@neon.test?edit',
			data: {
				error: 'Your profile changed since you opened it. Reload to see the latest, then save again.',
				values: { name: 'Neon Tide', bio: 'Rolling techno, mostly records' },
				reauth: false,
				conflict: { version: 'bafyreinewer', values: { name: 'Neon Tide', bio: 'Berlin techno, four hours at a time' } }
			}
		})
	)}
</Story>

<Story
	name="Asking to be listed in Find DJs"
	asChild
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await userEvent.click(canvas.getByRole('button', { name: 'More for this page' }));
		await expect(await canvas.findByRole('button', { name: 'Ask to be listed' })).toBeVisible();
	}}
>
	{@render page(unlisted())}
</Story>

<Story
	name="Saved, with a Promoter section now"
	asChild
	beforeEach={() => {
		pageState.url = new URL('https://localnetwork.computer/@neon.test?saved=promoting');
	}}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('link', { name: 'Book DJs' })).toHaveAttribute('href', '/dashboard/promoter');
	}}
>
	{@render page(owned(false))}
</Story>

<Story name="Your profile didn't save" asChild>{@render page(owned(true), { error: 'Add your name', values: { name: '', bio: 'Rolling techno' }, reauth: false })}</Story>

<Story name="Sign in again to edit your profile" asChild>{@render page({ ...owned(false), signedOut: true })}</Story>

<Story name="Follow failed" asChild>{@render page(data(fan, followState(12)), { error: "Following isn't available right now. Try again in a minute.", values: undefined, reauth: false })}</Story>

<Story name="Follow failed on a phone" asChild globals={phone}>{@render page(data(fan, followState(12)), { error: "Following isn't available right now. Try again in a minute.", values: undefined, reauth: false })}</Story>

<Story name="Sign in again to follow" asChild>{@render page(data(fan, followState(12)), { error: 'Sign in again to follow DJs', values: undefined, reauth: true })}</Story>
