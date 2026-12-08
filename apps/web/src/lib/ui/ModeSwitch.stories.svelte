<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { expect, fn, userEvent, within } from 'storybook/test';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import ModeSwitch from './ModeSwitch.svelte';

	const labels = { auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' };

	// The header's colour mode switch in each mode, and picked by click and by arrow key.
	const { Story } = defineMeta({
		title: 'Primitives/Mode switch',
		component: ModeSwitch,
		parameters: { layout: 'centered' },
		args: { scheme: 'dark', label: 'Colours', labels, onpick: fn() }
	});

</script>

<Story name="Dark" globals={desktop} />

<Story name="Match system" args={{ scheme: 'auto' }} globals={desktop} />

<Story name="Green" args={{ scheme: 'green' }} globals={desktop} />

<Story
	name="Picking a mode"
	args={{ scheme: 'green' }}
	globals={phone}
	play={async ({ canvasElement, args }) => {
		const modes = within(canvasElement).getByRole('radiogroup', { name: 'Colours' });
		await expect(within(modes).getByRole('radio', { name: 'Green' })).toBeChecked();
		await userEvent.click(within(modes).getByRole('radio', { name: 'Light' }));
		await expect(args.onpick).toHaveBeenCalledWith('light', expect.objectContaining({ x: expect.any(Number) }));
	}}
/>

<Story
	name="Picking by arrow key"
	play={async ({ canvasElement, args }) => {
		within(canvasElement).getByRole('radio', { name: 'Dark' }).focus();
		await userEvent.keyboard('{ArrowRight}');
		await expect(args.onpick).toHaveBeenCalledWith('light', expect.anything());
		await expect(within(canvasElement).getByRole('radio', { name: 'Light' })).toHaveFocus();
	}}
/>
