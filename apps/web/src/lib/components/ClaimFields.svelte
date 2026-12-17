<script lang="ts">
	import { formFields } from '#lib/form-fields.svelte.ts';
	import { claimTerms } from '#lib/requests.ts';
	import type { AccountView } from '#lib/types.ts';

	/** The evidence a claim gives, on an unclaimed DJ unless `terms` say a venue. Each has one relationship, so it isn't asked. */
	let {
		values,
		claimant,
		terms = claimTerms({})
	}: { values: Record<string, string>; claimant: AccountView; terms?: ReturnType<typeof claimTerms> } = $props();

	const { relationships, noun, example } = $derived(terms);

	const fields = $derived(formFields(values));

	// The proof has to name the claimant, or anyone could point a moderator at the real artist's bio.
	const proof = $derived(`localnetwork ${claimant.handle ? `@${claimant.handle}` : claimant.did}`);
</script>

<input type="hidden" name="relationship" value={relationships[0].value} />
<div>
	<label class="label" for="evidence">How can a moderator verify this?</label>
	<textarea id="evidence" name="evidence" class="input min-h-32" required maxlength="2000" aria-describedby="evidence-hint" placeholder={example} bind:value={fields.evidence}></textarea>
	<p id="evidence-hint" class="hint">Add <code class="font-mono break-all text-fg">{proof}</code> to the {noun}'s bio or website, or post it from the {noun}'s account, then say where.</p>
</div>
<div>
	<label class="label" for="links">Supporting links</label>
	<textarea id="links" name="links" class="input" placeholder="One per line" bind:value={fields.links}></textarea>
</div>
