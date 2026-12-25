<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { siteNav } from '#lib/nav.ts';
	import { sticksOut } from '#lib/testing/sideways.ts';
	import { largeText } from '#lib/testing/text-size.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import type { Viewer } from '#lib/types.ts';
	import ModeSwitch from '@localnetwork/ui/ModeSwitch.svelte';
	import SiteHeader from '@localnetwork/ui/SiteHeader.svelte';

	const viewer = (handle: string, isStaff: boolean): Viewer => ({ did: `did:plc:${handle}`, handle: `${handle}.test`, roles: isStaff ? ['moderator'] : [], isAdmin: false, isStaff, spacesCapable: true });

	// The header as the layout gets it from siteNav, signed out, signed in, and as staff with requests waiting.
	const signedOut = siteNav(null, 0);

	const member = siteNav(viewer('neon', false), 0);

	const staff = siteNav(viewer('ada', true), 3);

	const { Story } = defineMeta({
		title: 'Primitives/Site header',
		component: SiteHeader,
		tags: ['autodocs'],
		parameters: { layout: 'fullscreen' },
		args: signedOut
	});

	/** Nothing reaches past the window's edge, so the page doesn't scroll sideways. */
	const fits = async () => {
		await expect(sticksOut()).toBeUndefined();
	};

	/** Opens the account menu, which has no prop of its own. */
	const openAccount = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		canvasElement.querySelector<HTMLButtonElement>('button[aria-label^="Account"]')?.click();
	};
</script>

<Story name="Signed out" args={{ current: '/match' }} globals={desktop} tags={['desktop-only']} />

<Story name="Signed in" args={{ ...member, current: '/dashboard/bookings' }} globals={desktop} tags={['desktop-only']} />

<Story name="Signed in, account menu open" args={member} globals={desktop} tags={['desktop-only']} play={openAccount} />

<Story name="Staff with requests waiting" args={{ ...staff, current: '/admin' }} globals={desktop} tags={['desktop-only']} play={openAccount} />

<Story name="Phone" globals={phone} />

<Story name="Phone, menu open" args={{ open: true, current: '/djs' }} globals={phone} />

<Story name="Phone, staff with requests waiting" args={staff} globals={phone} />

<Story name="Phone, staff menu open" args={{ ...staff, open: true }} globals={phone} />

<!-- With the lightMode flag on the layout passes the color mode switch: in the bar from a small tablet up, in the menu on
a phone. -->
{#snippet modes()}<ModeSwitch scheme="dark" label="Colors" labels={{ auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' }} onpick={() => undefined} />{/snippet}

<Story name="Signed in, with color modes" globals={desktop} tags={['desktop-only']} asChild><SiteHeader {...member} current="/dashboard/bookings" {modes} /></Story>

<!-- The Colors row is as tall as the menu's other rows. -->
<Story
	name="Phone, menu open, with color modes"
	globals={phone}
	asChild
	play={async ({ canvasElement }) => {
		const menu = within(canvasElement).getByRole('navigation', { name: 'Menu' });
		const height = (element: Element | null) => element?.getBoundingClientRect().height;
		await expect(height(within(menu).getByText('Colors', { exact: true }).parentElement)).toBe(height(within(menu).getByRole('link', { name: 'Dashboard' })));
	}}
><SiteHeader {...member} open {modes} modesLabel="Colors" /></Story>

<!-- With text at 200% the bar folds into the menu sooner, and on a phone the logo keeps only its mark. -->
<Story name="Signed in, text at 200%" globals={desktop} tags={['desktop-only']} asChild beforeEach={largeText} play={fits}><SiteHeader {...staff} current="/dashboard/bookings" {modes} /></Story>

<Story name="Phone, menu open, text at 200%" globals={phone} asChild beforeEach={largeText} play={fits}><SiteHeader {...staff} open {modes} modesLabel="Colors" /></Story>
