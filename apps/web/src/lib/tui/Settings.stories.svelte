<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { drawn } from './play.ts';
	import TuiStory from './TuiStory.svelte';

	/** The player's Settings dialog (`settings`, by name in `:`): the sections down the side, the settings of the one selected beside them, typing to search them all, and ←→ changing a choice in place. */
	const { Story } = defineMeta({ title: 'Terminal/Settings', component: TuiStory, tags: ['tui'] });
</script>

<Story name="Looks, 80 wide" args={{ id: 'settings/defaults-narrow' }} play={drawn('Settings', '‹ as the terminal says ›', 'esc close')} />

<Story name="Looks, 160 wide" args={{ id: 'settings/defaults-wide' }} play={drawn('Settings', '‹ as the terminal says ›', 'esc close')} />

<Story name="My Settings changed, 80 wide" args={{ id: 'settings/players-narrow' }} play={drawn('‹ Off ›', 'My Settings, for every drive')} />

<Story name="My Settings changed, 160 wide" args={{ id: 'settings/players-wide' }} play={drawn('‹ Off ›', 'My Settings, for every drive')} />

<Story name="The sections, 80 wide" args={{ id: 'settings/sections-narrow' }} play={drawn('enter settings', 'Change the keys…')} />

<Story name="The sections, 160 wide" args={{ id: 'settings/sections-wide' }} play={drawn('enter settings', 'Change the keys…')} />

<Story name="Searching, 80 wide" args={{ id: 'settings/search-narrow' }} play={drawn('Players · Player', '‹ Unlock ›', 'esc clear')} />

<Story name="Searching, 160 wide" args={{ id: 'settings/search-wide' }} play={drawn('Players · Player', '‹ Unlock ›', 'esc clear')} />

<Story name="Nothing matches, 80 wide" args={{ id: 'settings/no-match-narrow' }} play={drawn('No setting has those words.', 'esc clear')} />

<Story name="Nothing matches, 160 wide" args={{ id: 'settings/no-match-wide' }} play={drawn('No setting has those words.', 'esc clear')} />
