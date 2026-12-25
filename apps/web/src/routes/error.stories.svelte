<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import ErrorPage from './+error.svelte';
	import { phone } from '#lib/testing/viewports.ts';
	import { page } from '$app/state';

	/**
	 * The site's error page, for a page that isn't there, an account that isn't active, a space that can't be read, and a
	 * fault. Only a fault or a space that can't be read shows a reference to report, and only staff see why a page is hidden.
	 */
	const { Story } = defineMeta({ title: 'Patterns/Error page', component: ErrorPage, parameters: { layout: 'fullscreen' } });

	const at = (status: number, message: string, title?: string, reason?: string) => () => {
		page.url = new URL('https://localnetwork.computer/@nobody.test');
		page.status = status;
		page.error = { status, message, title, reason, requestId: 'req-3f2a' };
	};
</script>

<Story
	name="Not found"
	beforeEach={at(404, 'Not Found')}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('heading', { level: 1, name: "We couldn't find that page" })).toBeVisible();
		await expect(canvas.queryByText(/Reference/)).toBeNull();
	}}
/>

<Story
	name="Something went wrong"
	beforeEach={at(500, 'Internal Error')}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByText('Reference: req-3f2a')).toBeVisible();
	}}
/>

<Story
	name="Account isn't active"
	beforeEach={at(404, 'Their profile and sets come back when the account does.', "@mara.test isn't active")}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('heading', { level: 1, name: "@mara.test isn't active" })).toBeVisible();
		await expect(canvas.queryByText('Error 404')).toBeNull();
	}}
/>

<Story
	name="Account taken down, as staff see it"
	beforeEach={at(404, 'Their profile and sets come back when the account does.', "@mara.test isn't active", "Hidden by a !takedown label from Bluesky's moderation service, applied 2026-12-03.")}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('heading', { level: 1, name: "@mara.test isn't active" })).toBeVisible();
		await expect(canvas.getByText("Hidden by a !takedown label from Bluesky's moderation service, applied 2026-12-03.")).toBeVisible();
	}}
/>

<Story
	name="Account deleted"
	beforeEach={at(410, 'Their profile and sets are gone.', '@mara.test was deleted')}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('heading', { level: 1, name: '@mara.test was deleted' })).toBeVisible();
	}}
/>

<!-- A handle has few places to break, so a long one has to wrap rather than push the page sideways on a phone. -->
<Story
	name="Account isn't active, long handle, on a phone"
	globals={phone}
	beforeEach={at(404, 'Their profile and sets come back when the account does.', "@djmarathonsoundsystem.berlin isn't active")}
	play={async ({ canvasElement }) => {
		await expect(canvasElement.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(canvasElement.ownerDocument.documentElement.clientWidth);
	}}
/>

<!-- On a phone the actions fill the page's width, however short the heading above them is. -->
<Story
	name="Account deleted, on a phone"
	globals={phone}
	beforeEach={at(410, 'Their profile and sets are gone.', '@mara.test was deleted')}
	play={async ({ canvasElement }) => {
		const page = canvasElement.querySelector('.container-page');
		const home = within(canvasElement).getByRole('link', { name: 'Back to home' });
		const gutters = page ? Number.parseFloat(getComputedStyle(page).paddingLeft) * 2 : 0;

		await expect(home.getBoundingClientRect().width).toBe((page?.clientWidth ?? 0) - gutters);
	}}
/>

<!-- A space read whose host is down, as press kits' private parts are. Its own heading, not the directory's. -->
<Story
	name="Space can't be read"
	beforeEach={at(503, "This space can't be read right now. Try again in a few minutes.", "Can't load this page")}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('heading', { level: 1, name: "Can't load this page" })).toBeVisible();
		await expect(canvas.getByText("This space can't be read right now. Try again in a few minutes.")).toBeVisible();
		await expect(canvas.queryByText('Directory offline')).toBeNull();
		await expect(canvas.getByText('Reference: req-3f2a')).toBeVisible();
	}}
/>

<Story
	name="Space can't be read, on a phone"
	globals={phone}
	beforeEach={at(503, "This space can't be read right now. Try again in a few minutes.", "Can't load this page")}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('heading', { level: 1, name: "Can't load this page" })).toBeVisible();
		await expect(canvasElement.ownerDocument.documentElement.scrollWidth).toBeLessThanOrEqual(canvasElement.ownerDocument.documentElement.clientWidth);
	}}
/>

<!-- A space its authority says was deleted reads as a page that isn't there. -->
<Story
	name="Space deleted"
	beforeEach={at(404, 'This space was deleted.')}
	play={async ({ canvasElement }) => {
		const canvas = within(canvasElement);
		await expect(canvas.getByRole('heading', { level: 1, name: "We couldn't find that page" })).toBeVisible();
		await expect(canvas.getByText('This space was deleted.')).toBeVisible();
		await expect(canvas.queryByText(/Reference/)).toBeNull();
	}}
/>
