<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, fn, userEvent, within } from 'storybook/test';
	import { green, light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import ModeSwitch from '@localnetwork/ui/ModeSwitch.svelte';

	const labels = { auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' };

	// The header's color mode switch in each mode, drawn on that mode's ground, and picked by click and by arrow key.
	const { Story } = defineMeta({
		title: 'Primitives/Mode switch',
		component: ModeSwitch,
		parameters: { layout: 'centered' },
		args: { scheme: 'dark', label: 'Colors', labels, onpick: fn() }
	});

</script>

<Story name="Dark" globals={desktop} tags={['desktop-only']} />

<Story name="Match system" args={{ scheme: 'auto' }} globals={desktop} tags={['desktop-only']} />

<Story name="Light" args={{ scheme: 'light' }} globals={desktop} tags={['desktop-only']} beforeEach={light} />

<Story name="Green" args={{ scheme: 'green' }} globals={desktop} tags={['desktop-only']} beforeEach={green} />

<Story
	name="Picking a mode"
	args={{ scheme: 'green' }}
	globals={phone}
	play={async ({ canvasElement, args }) => {
		const modes = within(canvasElement).getByRole('radiogroup', { name: 'Colors' });
		await expect(within(modes).getByRole('radio', { name: 'Green' })).toBeChecked();
		const light = within(modes).getByRole('radio', { name: 'Light' });
		await userEvent.click(light);
		// The sweep starts from the picked mode's center. Storybook's instrumenter wraps a bare function argument, so
		// `expect.any(Number)` never matches in a play function.
		const box = light.getBoundingClientRect();
		await expect(args.onpick).toHaveBeenCalledWith('light', { x: box.left + box.width / 2, y: box.top + box.height / 2 });
	}}
/>

<Story
	name="Picking by arrow key"
	play={async ({ canvasElement, args }) => {
		within(canvasElement).getByRole('radio', { name: 'Dark' }).focus();
		await userEvent.keyboard('{ArrowRight}');
		// No point to sweep from: a keyboard pick switches without the sweep.
		await expect(args.onpick).toHaveBeenCalledWith('light', undefined);
		await expect(within(canvasElement).getByRole('radio', { name: 'Light' })).toHaveFocus();
	}}
/>
