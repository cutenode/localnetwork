<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { phone } from '#lib/testing/viewports.ts';
	import HowSignInWorks from './HowSignInWorks.svelte';

	const { Story } = defineMeta({ title: 'Patterns/How signing in works', component: HowSignInWorks, tags: ['autodocs'], args: { id: 'how' } });

	/** Opens the dialog, which has no prop of its own. */
	const open = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		canvasElement.querySelector('dialog')?.showModal();
	};
</script>

<!-- The open dialog sits in the top layer, centred in the viewport, outside the story's own box. A frame as tall as
     the viewport puts it inside that box, so the screenshot is of the dialog itself. -->
<Story name="Open" play={open}>
	{#snippet template(args)}<div class="h-svh"><HowSignInWorks {...args} /></div>{/snippet}
</Story>

<Story name="Phone, open" play={open} globals={phone}>
	{#snippet template(args)}<div class="h-svh"><HowSignInWorks {...args} /></div>{/snippet}
</Story>
