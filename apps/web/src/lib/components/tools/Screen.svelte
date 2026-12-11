<script lang="ts">
	import type { Capture as CaptureData } from '#lib/tools/types.ts';
	import Capture from './Capture.svelte';
	import { DWELL, captureStage } from './capture-stage.svelte.ts';

	/**
	 * A tool's screen: a box of one fixed shape, so nothing moves when the picked capture changes,
	 * with each capture fitted inside it. A capture loads once it's picked or `pointed` at for a
	 * moment, so passing over others loads nothing, and once the picked one has loaded the ones on
	 * either side load too (see captureStage). The one showing stays up until the next has settled
	 * (loaded, or failed and left its alt text), so switching never flashes an empty screen.
	 */
	let { captures, selected, pointed }: { captures: CaptureData[]; selected: number; pointed?: number } = $props();

	const stage = captureStage(() => selected, { dwell: DWELL, count: () => captures.length });

	// Pointing away goes back to the selected capture, which drops the wait on the one left.
	$effect(() => stage.load(pointed ?? selected));
</script>

<div class="grid aspect-(--phone) overflow-hidden rounded-2xl border border-line bg-sunken p-2 sm:aspect-(--wide)" style:--phone="39 / 70" style:--wide="16 / 10">
	{#each captures as capture, i (i)}
		{#if stage.picked.has(i)}
			<div class={['relative [grid-area:1/1]', stage.showing !== i && 'invisible']} aria-hidden={stage.showing !== i}>
				<Capture {capture} class="absolute inset-0 h-full object-contain" sizes="(min-width: 1280px) 780px, (min-width: 1024px) 62vw, 100vw" onsettle={() => stage.settle(i)} />
			</div>
		{/if}
	{/each}
</div>
