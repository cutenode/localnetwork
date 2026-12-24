<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import hostList from '#lib/hosts.json' with { type: 'json' };
	import { green, light } from '#lib/testing/light.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import RootLayout from '../+layout.svelte';
	import Layout from './+layout.svelte';
	import Page from './+page.svelte';
	import CreatePage from './create/+page.svelte';
	import { page } from '$app/state';

	/**
	 * Sign-in: the real root and sign-in layouts around the real page, in each state it can be in, and the page for
	 * making an account. The stories draw under reduced motion, so each shows where its motion comes to rest.
	 */
	const { Story } = defineMeta({
		title: 'Patterns/Sign in',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/login');
		}
	});

	type Login = { next: string; purpose: string | null; error: string | null; reauth: boolean };

	const fresh: Login = { next: '/dashboard', purpose: null, error: null, reauth: false };

	const unknown = { error: "We couldn't find @nobody.test or reach its host. Check the handle, or make an account.", handle: 'nobody.test' };

	const atCreate = () => {
		page.url = new URL('https://localnetwork.computer/login/create');
	};

	const field = (canvasElement: HTMLElement) => within(canvasElement).getByRole('combobox', { name: 'Your handle' });

	/** Types a handle in, as someone would. */
	const typing = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await userEvent.type(field(canvasElement), 'neon.test');
		await expect(field(canvasElement)).toHaveValue('neon.test');
	};

	/** Sends a handle, held on this page instead of leaving for the host's. */
	const sending = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const canvas = within(canvasElement);
		canvasElement.querySelector('form')?.addEventListener('submit', (event) => event.preventDefault());
		await userEvent.type(field(canvasElement), 'neon.test');
		await userEvent.click(canvas.getByRole('button', { name: 'Sign in' }));
		await expect(canvas.getByRole('button', { name: 'Signing in…' })).toBeVisible();
	};
</script>

{#snippet create()}
	{@const data = { viewer: null, pendingRequests: 0, next: '/dashboard', hosts: hostList.hosts }}
	<RootLayout {data} params={{}}>
		<Layout {data} params={{}}><CreatePage {data} params={{}} form={null} /></Layout>
	</RootLayout>
{/snippet}

{#snippet signIn(login: Login, form: typeof unknown | null = null)}
	{@const data = { viewer: null, pendingRequests: 0, ...login }}
	<RootLayout {data} params={{}}>
		<Layout {data} params={{}}><Page {data} params={{}} {form} /></Layout>
	</RootLayout>
{/snippet}

<Story name="Empty" asChild>{@render signIn(fresh)}</Story>

<Story name="Empty on a phone" asChild globals={phone}>{@render signIn(fresh)}</Story>

<Story name="Empty in Light" asChild beforeEach={light}>{@render signIn(fresh)}</Story>

<Story name="Empty in Light on a phone" asChild globals={phone} beforeEach={light}>{@render signIn(fresh)}</Story>

<Story name="Empty in Green" asChild beforeEach={green}>{@render signIn(fresh)}</Story>

<Story name="Typing" asChild play={typing}>{@render signIn(fresh)}</Story>

<Story name="Signing in" asChild play={sending}>{@render signIn(fresh)}</Story>

<Story name="Signing in on a phone" asChild globals={phone} beforeEach={light} play={sending}>{@render signIn(fresh)}</Story>

<Story
	name="Handle not found"
	asChild
	play={async ({ canvasElement }) => {
		await expect(field(canvasElement)).toHaveAccessibleDescription(unknown.error);
	}}
>
	{@render signIn(fresh, unknown)}
</Story>

<Story name="Handle not found on a phone" asChild globals={phone}>{@render signIn(fresh, unknown)}</Story>

<!-- Back from the host, having said no. -->
<Story name="Declined" asChild>{@render signIn({ ...fresh, error: 'denied' })}</Story>

<!-- A session from before Local Network asked for a permission it needs now. -->
<Story name="Sign in again" asChild>{@render signIn({ ...fresh, reauth: true })}</Story>

<Story name="Sign in again on a phone" asChild globals={phone} beforeEach={light}>{@render signIn({ ...fresh, reauth: true })}</Story>

<!-- Making an account shares the sleeve. -->
<Story name="Make an account" asChild beforeEach={atCreate}>{@render create()}</Story>

<Story name="Make an account on a phone" asChild globals={phone} beforeEach={atCreate}>{@render create()}</Story>
