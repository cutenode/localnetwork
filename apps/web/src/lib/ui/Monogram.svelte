<script lang="ts">
	import { initials } from '#lib/format.ts';
	import { monogramSwatch } from './monogram.ts';

	/**
	 * A name's initials on one of the track colours, the stand-in wherever there's no photo. `transition` is its
	 * view-transition-name, like Avatar's.
	 */
	let { name, size = 'md', transition }: { name: string; size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl' | '2xl'; transition?: string } = $props();

	const sizes = { xs: 'size-5 rounded-xs text-micro', sm: 'size-8 rounded-sm text-caption', md: 'size-10 rounded-sm text-label', lg: 'size-11 rounded-sm text-small', xl: 'size-16 rounded-sm text-heading', '2xl': 'size-20 rounded-md text-monogram sm:size-28 sm:text-monogram-lg' };

	const tile = $derived(monogramSwatch(name));
</script>

<span aria-hidden="true" class={['grid shrink-0 place-items-center font-bold', sizes[size]]} style:background-color={tile.background} style:color={tile.ink} style:view-transition-name={transition} style:view-transition-class={transition && `photo-${size}`}>{initials(name)}</span>
