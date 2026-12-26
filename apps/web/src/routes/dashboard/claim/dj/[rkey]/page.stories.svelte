<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { accountLayout } from '#lib/testing/account.ts';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import ClaimDjPage from './+page.svelte';
	import type { PageData } from './$types';

	/**
	 * Claiming a DJ a lineup named: prove one of their links with Keytrace and it's yours at once, or ask a moderator.
	 * As it opens, after Keytrace found nothing, after a refused claim, and for a DJ with no links (only the moderator
	 * way), at 1280px and 390px, in the dark palette and the light one.
	 */
	const { Story } = defineMeta({ title: 'Pages/Claim a DJ' });

	const dj: PageData['dj'] = {
		uri: 'at://did:plc:root/computer.localnetwork.performer.unclaimed/3kada22222222',
		name: 'DJ Ada',
		links: [
			{ kind: 'soundcloud', url: 'https://soundcloud.com/ada' },
			{ kind: 'instagram', url: 'https://instagram.com/ada.wav' }
		],
		path: '/dj/3kada22222222/dj-ada'
	};

	const data = { ...accountLayout, dj, claimant: { did: 'did:plc:ada', handle: 'ada.test' } };

	const keytraceMissed = { keytraceError: "None of your Keytrace proofs are for this DJ's links" };

	const claimRefused = { error: 'Tell the moderators how to verify your claim', values: { relationship: 'self', evidence: '' }, reauth: false };

	const both = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const canvas = within(canvasElement);

		await expect(canvas.getByRole('button', { name: 'Check my Keytrace proofs' })).toBeInTheDocument();
		await expect(canvas.getByRole('button', { name: 'Submit claim' })).toBeInTheDocument();
	};

	/** The refusal shows beside the form it came from, once. */
	const saysWhy = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getAllByRole('alert').map((alert) => alert.textContent?.trim())).toEqual([text]);
	};

	const moderatorOnly = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).queryByRole('button', { name: 'Check my Keytrace proofs' })).toBeNull();
	};
</script>

<Story name="Opened" asChild globals={desktop} tags={['desktop-only']} play={both}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={null} /></Story>

<Story name="Opened, light" asChild globals={desktop} tags={['desktop-only']} beforeEach={light} play={both}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={null} /></Story>

<Story name="Opened, phone" asChild globals={phone} play={both}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={null} /></Story>

<Story name="Opened, phone, light" asChild globals={phone} beforeEach={light} play={both}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={null} /></Story>

<Story name="Keytrace found nothing" asChild globals={desktop} tags={['desktop-only']} play={saysWhy(keytraceMissed.keytraceError)}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={keytraceMissed} /></Story>

<Story name="Keytrace found nothing, phone, light" asChild globals={phone} beforeEach={light} play={saysWhy(keytraceMissed.keytraceError)}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={keytraceMissed} /></Story>

<Story name="Claim refused" asChild globals={desktop} tags={['desktop-only']} play={saysWhy(claimRefused.error)}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={claimRefused} /></Story>

<Story name="Claim refused, phone, light" asChild globals={phone} beforeEach={light} play={saysWhy(claimRefused.error)}><ClaimDjPage {data} params={{ rkey: '3kada22222222' }} form={claimRefused} /></Story>

<Story name="No links" asChild globals={desktop} tags={['desktop-only']} play={moderatorOnly}><ClaimDjPage data={{ ...data, dj: { ...dj, links: [] } }} params={{ rkey: '3kada22222222' }} form={null} /></Story>

<Story name="No links, phone, light" asChild globals={phone} beforeEach={light} play={moderatorOnly}><ClaimDjPage data={{ ...data, dj: { ...dj, links: [] } }} params={{ rkey: '3kada22222222' }} form={null} /></Story>
