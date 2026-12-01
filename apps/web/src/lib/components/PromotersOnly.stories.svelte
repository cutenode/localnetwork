<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { expect, within } from 'storybook/test';
	import { phone } from '#lib/testing/viewports.ts';
	import PromotersOnly from './PromotersOnly.svelte';

	/** Where a promoter's form would be, for someone whose profile doesn't have the promoter sections on. */
	const { Story } = defineMeta({ title: 'Patterns/Promoters only', component: PromotersOnly, tags: ['autodocs'] });
</script>

<Story
	name="Inquiry"
	args={{ title: 'Only promoters send inquiries' }}
	play={async ({ canvasElement }) => {
		await expect(within(canvasElement).getByRole('link', { name: 'Edit your profile' })).toHaveAttribute('href', '/dashboard/profile#section-promoter');
	}}
/>

<Story name="Planner" args={{ title: 'The planner is for promoters' }} />

<Story name="Inquiry, on a phone" args={{ title: 'Only promoters send inquiries' }} globals={phone} />
