<script lang="ts">
	import CommandChoices from '#lib/components/tools/CommandChoices.svelte';
	import HotCues from '#lib/components/tools/HotCues.svelte';
	import { WithGuides } from '#lib/components/tools/index.ts';
	import type { InstallGuide } from '#lib/tools/types.ts';
	import Button from '@localnetwork/ui/Button.svelte';
	import Card from '@localnetwork/ui/Card.svelte';
	import CodeBlock from '@localnetwork/ui/CodeBlock.svelte';
	import type { PageProps } from './$types';

	let { data }: PageProps = $props();

	const tool = $derived(data.tool);
</script>

<div class="container-page flex flex-col gap-12 py-10 sm:gap-16 sm:py-14">
	<div class="flex flex-col gap-5">
		<nav aria-label="Breadcrumb"><a class="menu-link text-small" href="/tools">Tools</a></nav>
		<div class="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
			<div class="flex max-w-3xl min-w-0 flex-col gap-3">
				<p class="text-small text-pretty text-muted">{tool.kind}</p>
				<!-- The name is one long word: with text enlarged on a phone it breaks rather than runs off the screen. -->
				<h1 class="text-display wrap-anywhere">{tool.name}</h1>
				<p class="text-intro text-pretty text-muted">{tool.tagline}</p>
				<p class="max-w-[38rem] text-pretty text-fg-soft">{tool.summary}</p>
			</div>
			<div class="flex max-w-xs min-w-0 flex-col items-start gap-2">
				<!-- Wraps for the same reason. -->
				<Button href="#install" class="max-w-full text-center whitespace-normal">How to install it</Button>
				{#if tool.status}<p class="text-small text-muted">{#if tool.release}<a class="link" href={tool.release.href}>{tool.release.label}</a>.{' '}{/if}{tool.status}</p>{/if}
			</div>
		</div>
	</div>

	<!-- Remounted for each tool, so a cue picked on one doesn't carry over to the next. -->
	{#key tool.id}<HotCues tool={tool.name} cues={tool.cues} track={data.track} look={data.look} />{/key}

	<WithGuides tool={tool.id} guides={data.guides} lead={install}>
		{#each data.sections as section (section.title)}
			<section class="flex flex-col gap-3">
				<h2 class="text-heading">{section.title}</h2>
				<!-- Rendered on the server from the registry's Markdown, with raw HTML escaped. -->
				<div class="prose prose-site max-w-[38rem]">{@html section.html}</div>
			</section>
		{/each}
		<section aria-labelledby="next-title" class="flex flex-col gap-6 border-t border-line pt-10">
			<div class="flex flex-wrap items-center justify-between gap-4">
				<h2 id="next-title" class="text-heading">Ready to try {tool.name}?</h2>
				<Button href="#install" variant="secondary">Install it</Button>
			</div>
			{#if data.others.length}
				<ul aria-label="More tools" class="flex flex-col gap-3">
					{#each data.others as other (other.id)}
						<li><Card href="/tools/{other.id}" tone="outline" class="flex flex-col gap-1"><span class="font-semibold">{other.name}</span><span class="text-pretty text-muted">{other.tagline}</span></Card></li>
					{/each}
				</ul>
			{/if}
		</section>
	</WithGuides>
</div>

{#snippet install()}
		<section id="install" aria-labelledby="install-title" class="flex scroll-mt-6 flex-col gap-5">
			<h2 id="install-title" class="text-heading">Install</h2>
			{#if tool.install.ready}
				{@render guide(tool.install.ready, 'Step')}
				<div class="flex flex-col gap-5 border-t border-line pt-6">
					<h3 class="font-semibold">Or build it from source</h3>
					{@render guide(tool.install.source, 'Source step')}
				</div>
			{:else}
				{@render guide(tool.install.source, 'Step')}
			{/if}
		</section>
{/snippet}

<!-- Each command is a region of its own name, so the two guides' commands aren't all "Code". -->
{#snippet guide({ note, more, steps }: InstallGuide, numbered: string)}
	{#if note}<p class="-mt-2 max-w-[38rem] text-pretty text-muted">{note}{#if more}{' '}<a class="link" href={more.href}>{more.label}</a>{/if}</p>{/if}
	<ol class="flex flex-col gap-5">
		{#each steps as step, i (step.text)}
			<li class="flex gap-3.5">
				<span class="grid size-7 shrink-0 place-items-center rounded-full bg-raised font-mono text-caption text-fg-soft" aria-hidden="true">{i + 1}</span>
				<div class="flex min-w-0 flex-1 flex-col gap-3 pt-0.5">
					<p>{step.text}</p>
					{#if step.choices}<CommandChoices choices={step.choices} os={data.os} label="{numbered} {i + 1} command" more={step.more} />{/if}
					{#if step.command}<CodeBlock language="shell" code={step.command} label="{numbered} {i + 1} command" />{/if}
					{#if step.link}<Button href={step.link.href} class="max-w-full self-start text-center whitespace-normal">{step.link.label}</Button>{/if}
				</div>
			</li>
		{/each}
	</ol>
{/snippet}
