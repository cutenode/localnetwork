<script module lang="ts">
	import { ADDRESS } from '#lib/places.ts';
	import { defineMeta } from '@storybook/sveltekit';
	import { collect, type OnboardingData, STEPS } from '#lib/onboarding/checklist.ts';
	import { flagsOff } from '#lib/testing/flags.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import OnboardingChecklist from './OnboardingChecklist.svelte';

	const { Story } = defineMeta({
		title: 'Patterns/Onboarding checklist',
		component: OnboardingChecklist,
		tags: ['autodocs']
	});

	const fresh: OnboardingData = { profile: null, prefill: { name: 'Pat', hasAvatar: true }, listing: false, follows: false };

	const partly: OnboardingData = {
		profile: { basics: { name: 'Pat', bio: 'Warehouse techno, Berlin.' }, performer: {}, createdAt: '', updatedAt: '' },
		prefill: null,
		listing: false,
		follows: true
	};

	const finished: OnboardingData = {
		profile: {
			basics: {
				name: 'Pat',
				bio: 'Warehouse techno, Berlin.',
				avatar: { $type: 'blob', ref: { $link: 'bafy' }, mimeType: 'image/png', size: 1 },
				location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' },
				links: [{ kind: 'website', url: 'https://pat.test' }]
			},
			performer: {},
			takesInquiries: true,
			createdAt: '',
			updatedAt: ''
		},
		prefill: null,
		listing: true,
		follows: true
	};

	// A feature's step, as one would add it when its flag turns on for someone.
	const withFeature = [
		...STEPS,
		...collect({
			'./steps/mixes.ts': {
				default: { order: 80, title: 'Add a mix', gets: 'Promoters hear you before they book.', href: '/@me?edit', flag: 'parityCanary', done: () => false }
			}
		})
	];
</script>

<Story name="New account" args={{ data: fresh, flags: undefined }} globals={desktop} tags={['desktop-only']} />

<Story name="New account on a phone" args={{ data: fresh, flags: undefined }} globals={phone} />

<Story name="Partly done" args={{ data: partly, flags: undefined }} globals={desktop} tags={['desktop-only']} />

<Story name="Partly done on a phone" args={{ data: partly, flags: undefined }} globals={phone} />

<Story name="With a new feature's step" args={{ data: partly, flags: { ...flagsOff, parityCanary: true }, steps: withFeature }} globals={desktop} tags={['desktop-only']} />

<Story name="With a new feature's step on a phone" args={{ data: partly, flags: { ...flagsOff, parityCanary: true }, steps: withFeature }} globals={phone} />

<!-- Every step done: the checklist is gone. It draws nothing, so a frame shows that empty result and gives its
     screenshot something to hold. -->
<Story name="All done" args={{ data: finished, flags: undefined }} globals={desktop} tags={['desktop-only']}>
	{#snippet template(args)}<div class="min-h-16 border border-dashed border-line"><OnboardingChecklist {...args} /></div>{/snippet}
</Story>
