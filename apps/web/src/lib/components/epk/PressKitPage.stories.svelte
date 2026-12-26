<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { light } from '#lib/testing/light.ts';
	import { NEON_CONTENT, NEON_KIT_PERFORMER, NEON_KITS, neonKit } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import PressKitPage from './PressKitPage.svelte';
	import { page } from '$app/state';

	/**
	 * A DJ's press kit: the public part with the card for asking, and the whole of it for someone let in. Each at 1280px
	 * in the dark palette and at 390px in the light one.
	 */
	const { Story } = defineMeta({
		title: 'Press kits/Page',
		component: PressKitPage,
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/@neon.test/press-kits/3kclubs');
		}
	});

	const base = {
		epk: neonKit('3kclubs', 'Clubs', { mixes: [{ title: 'Warehouse Hours', url: 'https://soundcloud.com/neon/warehouse' }] }),
		performer: NEON_KIT_PERFORMER,
		base: NEON_KITS.view('3kclubs'),
		back: { href: NEON_KITS.home, label: "Neon Tide's press kits" },
		askHref: '/dashboard/access/3kclubs',
		dj: []
	};

	const asking = { ...base, content: null, access: { kind: 'canAsk' as const, rule: 'review' as const } };

	const letIn = { ...base, content: NEON_CONTENT, access: { kind: 'granted' as const, since: '2026-10-26T09:00:00Z' } };

	const shows = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getByText(text)).toBeVisible();
	};
</script>

<Story name="Asking" args={asking} globals={desktop} tags={['desktop-only']} play={shows('The rest of this press kit')} />

<Story name="Asking, phone, light" args={asking} globals={phone} beforeEach={light} play={shows('The rest of this press kit')} />

<Story name="Let in" args={letIn} globals={desktop} tags={['desktop-only']} play={shows('Patient and relentless.')} />

<Story name="Let in, phone, light" args={letIn} globals={phone} beforeEach={light} play={shows('Patient and relentless.')} />