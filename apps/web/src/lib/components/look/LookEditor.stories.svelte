<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import type { Look } from '#lib/theme/theme.ts';
	import LookEditor from './LookEditor.svelte';

	/**
	 * Dashboard → Look: starting from the site's look, editing the look in use, a look with a pair too faint to publish,
	 * and code pasted from a stylesheet, whose lines the reader ignores. Each at 1280px in the dark palette and at 390px
	 * in the light one.
	 */
	const { Story } = defineMeta({
		title: 'Pages/Look',
		component: LookEditor,
		parameters: { layout: 'padded' }
	});

	const nightShift: Look = {
		name: 'Night Shift',
		defaultScheme: 'dark',
		displayFont: 'dela-gothic-one',
		corners: 'soft',
		dark: { background: '#14061f', text: '#f5f7fb', accent: '#f0509a', onAccent: '#0a0a0f' },
		light: { background: '#fff4f8', text: '#1a0a14', accent: '#b0125b', onAccent: '#ffffff' }
	};

	const faint: Look = {
		name: 'Too faint',
		defaultScheme: 'light',
		light: { background: '#ffffff', text: '#bbbbbb', accent: '#ffee00', onAccent: '#ffffff' }
	};

	const owner = { name: 'Neon Tide', handle: 'neon.test', avatarUrl: null, genres: ['Electro', 'Breaks', 'Ghetto tech'] };

	const base = { owner, did: 'did:plc:neon', profileCid: 'bafyreiprofile', guardNavigation: () => {} };

	const fresh = { ...base, current: null };

	const inUse = { ...base, current: nightShift };

	const tooFaint = { ...base, current: faint };

	const pasted = {
		...fresh,
		form: {
			error: 'Fix the code first. Line 3: wobbly, corners are square, soft or round.',
			values: { code: '/* ~*~ my space ~*~ */\nbody { background: url(http://tracker.example/glitter.gif); }\n--corners: wobbly;\n--background: #003b6f;\n--accent: #ff8a00;\nposition: fixed;\n' }
		}
	};

	// The preview draws a failing look as picked, so owners see what they chose; the accessibility check reads the
	// editor around it.
	const asPicked = { a11y: { context: { exclude: ['[data-testid="look-preview"]'] } } };

	const shows = (text: string) => async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const [first] = await within(canvasElement).findAllByText(text, { exact: false });
		await expect(first).toBeVisible();
	};
</script>

<Story name="From the site's look" args={fresh} globals={desktop} tags={['desktop-only']} play={shows('Your look')} />
<Story name="From the site's look, phone, light" args={fresh} globals={phone} beforeEach={light} play={shows('Your look')} />
<Story name="Editing the look in use" args={inUse} globals={desktop} tags={['desktop-only']} play={shows('Night Shift')} />
<Story name="Editing the look in use, phone, light" args={inUse} globals={phone} beforeEach={light} play={shows('Night Shift')} />
<Story name="A pair too faint to publish" args={tooFaint} globals={desktop} tags={['desktop-only']} parameters={asPicked} play={shows('needs 4.5:1')} />
<Story name="A pair too faint to publish, phone, light" args={tooFaint} globals={phone} parameters={asPicked} beforeEach={light} play={shows('needs 4.5:1')} />
<Story name="Code pasted from a stylesheet" args={pasted} globals={desktop} tags={['desktop-only']} play={shows('selectors aren')} />
<Story name="Code pasted from a stylesheet, phone, light" args={pasted} globals={phone} beforeEach={light} play={shows('selectors aren')} />
