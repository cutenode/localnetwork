<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { DEMO_DJ_PROFILE } from '../../../scripts/seed-data.ts';
	import { djProfileSchema } from '#lib/dj-schema.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import DjStats from './DjStats.svelte';

	const profile = djProfileSchema.parse(DEMO_DJ_PROFILE);

	/** Neon's library stats from the seed data, as locallibrary publishes them. */
	const { Story } = defineMeta({ title: 'Patterns/DJ stats', component: DjStats, tags: ['autodocs'], args: { profile } });

	/** Energy, genres and artists share one row, each a column, the last reaching the row's end. */
	const oneRow = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const canvas = within(canvasElement);
		const sections = ['Energy', 'Genres in their library', 'Artists in their library'].map((name) => canvas.getByRole('region', { name }).getBoundingClientRect());
		const row = canvas.getByRole('region', { name: 'Energy' }).parentElement?.getBoundingClientRect();

		await expect(new Set(sections.map((s) => s.top)).size).toBe(1);
		await expect(sections.at(-1)?.right).toBeCloseTo(row?.right ?? 0, 0);
	};
</script>

<Story name="Every section" globals={desktop} tags={['desktop-only']} play={oneRow} />

<!-- A profile with only its era on file shows that and the credit line. -->
<Story
	name="Only the era"
	args={{ profile: djProfileSchema.parse({ generatedAt: '2026-10-01T00:00:00Z', era: { medianYear: 2018 } }) }}
	globals={desktop}
	tags={['desktop-only']}
/>

<Story name="Phone" globals={phone} />
