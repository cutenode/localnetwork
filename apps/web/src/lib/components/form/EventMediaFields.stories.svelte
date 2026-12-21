<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { EVENT_PICTURES } from '#lib/testing/event-pictures.ts';
	import { light } from '#lib/testing/light.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import EventMediaFields from './EventMediaFields.svelte';

	const { Story } = defineMeta({ title: 'Patterns/Event image fields', component: EventMediaFields, tags: ['autodocs'] });

	/** With nothing saved, one empty row to pick a file in. */
	const oneBlank = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getByLabelText('Image', { exact: true })).toBeInTheDocument();
	};

	/** A decorative one has no alt text to fill in. */
	const decorative = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getAllByRole('textbox', { name: 'Alt text' }).at(-1)).toHaveAttribute('readonly');
	};

	/** A refused save says why, and the alt text fields point to it. */
	const refused = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await expect(within(canvasElement).getAllByRole('textbox', { name: 'Alt text' })[0]).toHaveAccessibleDescription('Describe the image, or mark it decorative');
	};
</script>

<Story name="New event" play={oneBlank} />

<Story name="Saved images" args={{ saved: EVENT_PICTURES }} play={decorative} />

<Story name="Saved images, phone, light" args={{ saved: EVENT_PICTURES }} globals={phone} beforeEach={light} play={decorative} />

<Story name="Refused" args={{ saved: EVENT_PICTURES, error: 'Describe the image, or mark it decorative' }} play={refused} />
