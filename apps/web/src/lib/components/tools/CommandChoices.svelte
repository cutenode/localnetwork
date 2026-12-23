<script lang="ts">
	import { Check, Copy } from '@lucide/svelte';
	import type { InstallChoice, InstallLink, VisitorOs } from '#lib/tools/types.ts';
	import Button from '@localnetwork/ui/Button.svelte';
	import CodeBlock from '@localnetwork/ui/CodeBlock.svelte';

	/**
	 * An install step's command for each kind of computer, one at a time, so a copy takes one command and never another
	 * system's too. A switch picks which, starting on the first choice `for` the visitor's `os`, or the first. A line
	 * under the command says where it puts the tool, followed by `more`. `label` names the command's region.
	 */
	let { choices, os, label, more }: { choices: [InstallChoice, ...InstallChoice[]]; os?: VisitorOs; label: string; more?: InstallLink } = $props();

	const name = $props.id();

	let picked = $derived((choices.find((choice) => os && choice.for?.includes(os)) ?? choices[0]).label);

	const shown = $derived(choices.find((choice) => choice.label === picked) ?? choices[0]);

	let copied = $state(false);

	function pick(choice: InstallChoice) {
		picked = choice.label;
		copied = false;
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(shown.command);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}
</script>

<div class="flex min-w-0 flex-col gap-3">
	<fieldset class="flex flex-wrap gap-1.5 border-0 p-0">
		<legend class="sr-only">Your computer</legend>
		{#each choices as choice (choice.label)}
			<label class="chip-toggle"><input type="radio" class="sr-only" {name} value={choice.label} checked={choice.label === picked} onchange={() => pick(choice)} />{choice.label}</label>
		{/each}
	</fieldset>
	<CodeBlock language="shell" code={shown.command} {label} />
	<div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
		<p class="text-small text-pretty text-muted">{shown.where}{#if more}{' '}<a class="link" href={more.href}>{more.label}</a>{/if}</p>
		<Button variant="secondary" size="sm" onclick={copy}>{#if copied}<Check class="size-4" aria-hidden="true" />Copied{:else}<Copy class="size-4" aria-hidden="true" />Copy{/if}</Button>
	</div>
</div>
