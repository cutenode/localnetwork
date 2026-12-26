<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { light } from '#lib/testing/light.ts';
	import { neonKit } from '#lib/testing/press-kits.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import EpkAsk from './EpkAsk.svelte';

	/** Where someone asks to see the rest of a press kit, in each state they can find it in. 1280px dark and 390px light. */
	const { Story } = defineMeta({ title: 'Press kits/Ask', component: EpkAsk, tags: ['autodocs'] });

	const ask = { epk: neonKit('3kclubs', 'Clubs'), performer: { name: 'Neon Tide', avatarUrl: null }, kitHref: '/@neon.test/press-kits/3kclubs' };
</script>

<Story name="Can ask" args={{ ...ask, access: { kind: 'canAsk', rule: 'review' } }} globals={desktop} tags={['desktop-only']} />

<Story name="Can ask, phone, light" args={{ ...ask, access: { kind: 'canAsk', rule: 'review' } }} globals={phone} beforeEach={light} />

<Story name="Gets in at once" args={{ ...ask, access: { kind: 'canAsk', rule: 'auto' } }} globals={desktop} tags={['desktop-only']} />

<Story name="Asked, phone, light" args={{ ...ask, access: { kind: 'pending', since: '2026-10-25T12:00:00Z', approved: false } }} globals={phone} beforeEach={light} />

<Story name="Let in" args={{ ...ask, access: { kind: 'granted', since: '2026-10-26T09:00:00Z' } }} globals={desktop} tags={['desktop-only']} />

<Story name="Refused, phone, light" args={{ ...ask, access: { kind: 'canAsk', rule: 'review' }, error: 'You already asked' }} globals={phone} beforeEach={light} />
