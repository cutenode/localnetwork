<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import Button from '@localnetwork/ui/Button.svelte';

	const { Story } = defineMeta({
		title: 'Primitives/Button',
		component: Button,
		tags: ['autodocs'],
		args: { variant: 'primary', size: 'md' }
	});
</script>

<Story name="Primary">
	{#snippet template(args)}<Button variant={args.variant} size={args.size}>Find DJs near you</Button>{/snippet}
</Story>

<Story name="Secondary" args={{ variant: 'secondary' }}>
	{#snippet template(args)}<Button variant={args.variant} size={args.size}>Get listed</Button>{/snippet}
</Story>

<Story name="Ghost" args={{ variant: 'ghost' }}>
	{#snippet template(args)}<Button variant={args.variant} size={args.size}>Sign in</Button>{/snippet}
</Story>

<Story name="Sizes" asChild>
	<div class="flex flex-wrap items-center gap-3">
		<Button size="sm">Send inquiry</Button>
		<Button>Match DJs</Button>
		<Button size="lg">Find DJs near you</Button>
	</div>
</Story>

<Story name="As a link" asChild>
	<div class="flex flex-wrap gap-3">
		<Button href="/djs">Find DJs near you</Button>
		<Button href="/@me?edit#section-performer" variant="secondary">Get listed</Button>
	</div>
</Story>

<Story name="Disabled" asChild>
	<div class="flex flex-wrap gap-3">
		<Button disabled>Send inquiry</Button>
		<Button disabled variant="secondary">Save</Button>
	</div>
</Story>
