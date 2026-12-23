<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import EditMode from '#lib/components/edit/EditMode.svelte';
	import InlineText from '#lib/components/edit/InlineText.svelte';
	import type { EditRefusal } from '#lib/components/edit/types.ts';
	import MixSetField from '#lib/components/form/MixSetField.svelte';
	import type { MixEditMode } from '#lib/server/mix-editor.ts';

	/**
	 * A mix's page in edit mode, for the DJ whose mix it is: the page as everyone sees it (`page`), and with `editing` the
	 * same page with its title in place as a field and its link, length, year and linked set under the summary. The
	 * tracklist comes from locallibrary, so it stays as it is.
	 */
	let {
		edit,
		name,
		form,
		page,
		enhance
	}: {
		edit: Partial<MixEditMode>;
		/** The mix's title, for the bar. */
		name: string;
		/** The page's action data: a save refused without scripts. */
		form?: Partial<EditRefusal> | null;
		page: Snippet<[editing?: { title: Snippet; fields: Snippet }]>;
		/** How the page's form is sent: SvelteKit's, unless a story answers for the server. */
		enhance?: ComponentProps<typeof EditMode>['enhance'];
	} = $props();

	const refusal: EditRefusal | null = $derived(form?.error ? { ...form, error: form.error, reauth: form.reauth ?? false } : null);

	const labels = { mixTitle: 'Title', mixUrl: 'Link', mixDuration: 'Length', mixYear: 'Year', mixSet: 'Set' };
</script>

<EditMode subject={edit.subject} can={edit.can} role={edit.role} editing={edit.editing} version={edit.version ?? ''} signedOut={edit.signedOut} unsupported={edit.unsupported} {name} status="listed" {labels} form={refusal} {enhance}>
	{#snippet children(view)}
		{#if view.editing && edit.editor}
			{@const { values, sets } = edit.editor}
			{@const linkError = view.error('mixUrl')}
			{#snippet title()}
				<InlineText name="mixTitle" label="Title" placeholder="Mix" value={view.value('mixTitle', values.mixTitle)} error={view.error('mixTitle')} readonly={view.busy} class="text-title" />
			{/snippet}
			{#snippet fields()}
				<div class="mt-3 flex max-w-xl flex-col gap-3">
					<div>
						<label class="label" for="mix-url">Link</label>
						<input id="mix-url" class="input" name="mixUrl" inputmode="url" required maxlength="2000" placeholder="https://soundcloud.com/…" value={view.value('mixUrl', values.mixUrl)} aria-invalid={linkError ? true : undefined} aria-describedby={linkError ? 'mix-url-error' : undefined} readonly={view.busy} />
						{#if linkError}<p id="mix-url-error" class="mt-1 text-small text-critical">{linkError}</p>{/if}
					</div>
					<div class="grid grid-cols-2 gap-3 sm:max-w-80">
						<div>
							<label class="label" for="mix-duration">Length (min)</label>
							<input id="mix-duration" class="input" name="mixDuration" type="number" min="1" max="1440" value={view.value('mixDuration', values.mixDuration)} readonly={view.busy} />
						</div>
						<div>
							<label class="label" for="mix-year">Year</label>
							<input id="mix-year" class="input" name="mixYear" type="number" min="1950" max="2100" value={view.value('mixYear', values.mixYear)} readonly={view.busy} />
						</div>
					</div>
					<MixSetField {sets} value={view.value('mixSet', values.mixSet)} id="mix-set" />
				</div>
			{/snippet}
			{@render page({ title, fields })}
		{:else}
			{@render page()}
		{/if}
	{/snippet}
</EditMode>
