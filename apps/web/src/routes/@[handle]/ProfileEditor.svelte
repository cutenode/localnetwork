<script lang="ts">
	import type { Snippet } from 'svelte';
	import { enhance } from '$app/forms';
	import PlacePicker from '#lib/components/PlacePicker.svelte';
	import EditMode from '#lib/components/edit/EditMode.svelte';
	import InlineText from '#lib/components/edit/InlineText.svelte';
	import PictureField from '#lib/components/edit/PictureField.svelte';
	import type { EditRefusal } from '#lib/components/edit/types.ts';
	import FormSection from '#lib/components/form/FormSection.svelte';
	import LinkFields from '#lib/components/form/LinkFields.svelte';
	import PerformerFields from '#lib/components/form/PerformerFields.svelte';
	import PromoterFields from '#lib/components/form/PromoterFields.svelte';
	import { requestHref } from '#lib/requests.ts';
	import type { ProfileEditMode } from '#lib/server/profile-editor.ts';
	import type { ProfileFormValues } from '#lib/types.ts';

	/**
	 * A profile page in edit mode, for the person it's about: the page as everyone sees it (`page`, drawn as a signed-out
	 * visitor sees it while they view it as one), and with `editing` the same layout with each part as its field, every
	 * one the profile record holds. The sections a profile has on are boxes here, and the fields of one show while its
	 * box is ticked. Asking to be listed in Find DJs and allowing the form to change Bluesky pronouns are forms of their
	 * own, outside the page's form, which their controls reach with `form=`.
	 */
	let {
		edit,
		name,
		avatarUrl,
		form,
		page
	}: {
		edit: Partial<ProfileEditMode>;
		name: string;
		avatarUrl: string | null;
		/** The page's action data: a save, or a request to be listed, refused. */
		form?: Partial<EditRefusal> | null;
		page: Snippet<[visitor: boolean]>;
	} = $props();

	const editor = $derived(edit.editor);

	// A save refused without scripts echoes what was typed, over what the profile had.
	const values: ProfileFormValues = $derived({ ...editor?.values, ...form?.values });

	// What the boxes say now, from the saved profile until ticked.
	let performer = $derived(editor?.sectionsOn.performer ?? false);

	let promoter = $derived(editor?.sectionsOn.promoter ?? false);

	// Only a save echoes the form's values; anything else refused here was the request to be listed.
	const refusal: EditRefusal | null = $derived(form?.values ? { ...form, error: form.error ?? '', reauth: form.reauth ?? false } : null);

	const listingError = $derived(form && !form.values ? form.error : undefined);

	const labels = { name: 'Name', bio: 'Bio', pronouns: 'Pronouns', city: 'City', region: 'Region', country: 'Country', tagline: 'Tagline', genres: 'Sound' };
</script>

<EditMode subject={edit.subject} can={edit.can} role={edit.role} editing={edit.editing} version={edit.version ?? ''} signedOut={edit.signedOut} {name} status="listed" {labels} form={refusal}>
	{#snippet children(view)}
		{#if view.editing && editor}
			<div class="border-b border-line">
				<div class="container-page flex flex-col gap-5 py-10 sm:flex-row sm:items-end sm:py-14">
					<div id="avatar"><PictureField src={avatarUrl} error={view.error('avatar')} readonly={view.busy} /></div>
					<div class="flex min-w-0 flex-1 flex-col gap-3">
						<h1 class="text-title">
							<InlineText name="name" label="Name" required placeholder="Your name" value={view.value('name', values.name ?? '')} error={view.error('name')} readonly={view.busy} class="text-title" />
						</h1>
						{#if editor.pronounsEdit === 'field'}
							<div class="sm:max-w-60">
								<label class="label" for="pronouns">Pronouns <span class="font-normal text-fg-subtle">(optional)</span></label>
								<input id="pronouns" class="input" name="pronouns" value={view.value('pronouns', values.pronouns ?? '')} maxlength="24" readonly={view.busy} />
							</div>
						{:else}
							<p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-small text-muted">
								<span>{editor.pronouns || 'No pronouns set'}</span>
								{#if editor.pronounsEdit === 'allow'}<button class="btn-ghost btn-sm" form="allow-pronouns" formnovalidate>Edit pronouns</button>{:else}<span>Change them on Bluesky</span>{/if}
							</p>
						{/if}
					</div>
				</div>
			</div>

			<div class="container-page grid gap-x-10 gap-y-8 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(18rem,22rem)]">
				<div class="flex min-w-0 flex-col gap-8">
					<div id="bio">
						<InlineText name="bio" label="Bio" multiline placeholder="Who you are and what you play" value={view.value('bio', values.bio ?? '')} error={view.error('bio')} readonly={view.busy} class="text-body text-fg-soft" />
					</div>
					<FormSection title="What you do" description="Each adds its own part of your profile. You can turn them on and off any time.">
						<div class="flex items-start gap-3">
							<input id="section-performer" type="checkbox" class="checkbox mt-0.5" name="section" value="performer" aria-describedby="section-performer-hint" bind:checked={performer} />
							<div class="flex flex-col gap-0.5">
								<label class="text-fg" for="section-performer">I play out as a DJ</label>
								<p id="section-performer-hint" class="text-small text-muted">{editor.sectionsOn.performer && !performer ? "Saving deletes what's in your DJ section." : 'Your sound, sets, fees and mixes, for promoters looking to book.'}</p>
							</div>
						</div>
						<div class="flex items-start gap-3">
							<input id="section-promoter" type="checkbox" class="checkbox mt-0.5" name="section" value="promoter" aria-describedby="section-promoter-hint" bind:checked={promoter} />
							<div class="flex flex-col gap-0.5">
								<label class="text-fg" for="section-promoter">I put on shows</label>
								<p id="section-promoter-hint" class="text-small text-muted">{editor.sectionsOn.promoter && !promoter ? "Saving deletes the cities you book in." : 'The cities you book in, and a Promoter section on your dashboard.'}</p>
							</div>
						</div>
					</FormSection>
					{#if performer}
						<PerformerFields {values} sets={editor.sets} />
						<FormSection title="Inquiries" description="Whether promoters can ask to book you here.">
							<div class="flex items-start gap-3">
								<input id="takes-inquiries" type="checkbox" class="checkbox mt-0.5" name="takesInquiries" aria-describedby="takes-inquiries-hint" checked={values.takesInquiries === true} />
								<div class="flex flex-col gap-0.5">
									<label class="text-fg" for="takes-inquiries">Take inquiries</label>
									<p id="takes-inquiries-hint" class="text-small text-muted">Your profile gets a Send inquiry button once staff list you in Find DJs.</p>
								</div>
							</div>
							<p class="m-0 text-small text-muted">Your booking contact and what each fee level costs stay private: <a class="link" href="/dashboard/profile/booking">Booking details</a>.</p>
						</FormSection>
					{/if}
					{#if promoter}<PromoterFields {values} />{/if}
				</div>

				<aside class="flex min-w-0 flex-col gap-6">
					{#if editor.sectionsOn.performer}
						<section id="listing" aria-labelledby="listing-title" class="card flex flex-col gap-3 p-5">
							<h2 id="listing-title" class="section-title">Find DJs</h2>
							{#if editor.listing}
								<p class="text-small text-muted">Staff list you in Find DJs, so promoters searching there find you.</p>
							{:else if editor.listRequest}
								<p class="text-small text-muted">You asked to be listed. <a class="link" href={requestHref(editor.listRequest)}>See your review request</a></p>
							{:else}
								<p class="text-small text-muted">Ask staff to list you, so promoters searching Find DJs find you. They look at your profile as it is when they review.</p>
								<div>
									<label class="label" for="listing-message">Note to staff <span class="font-normal text-fg-subtle">(optional)</span></label>
									<textarea id="listing-message" class="input py-2.5" name="message" maxlength="2000" form="listing-request"></textarea>
								</div>
								{#if listingError}<p class="text-small text-critical">{listingError}</p>{/if}
								<button class="btn-secondary self-start" form="listing-request">Ask to be listed</button>
							{/if}
						</section>
					{/if}
					<section aria-labelledby="where" class="card flex flex-col gap-3 p-5">
						<h2 id="where" class="section-title">Where</h2>
						<PlacePicker {values} geocoder={editor.geocoder} required={false} />
					</section>
					<section aria-labelledby="links" class="card flex flex-col gap-3 p-5">
						<h2 id="links" class="section-title">Links</h2>
						<LinkFields saved={values.links} />
					</section>
				</aside>
			</div>
		{:else}
			{@render page(view.visitor)}
		{/if}
	{/snippet}
</EditMode>

{#if editor}
	<!-- Outside the page's form, which can't hold another; their controls above join them with `form=`. -->
	<form id="allow-pronouns" method="POST" action="?/allowPronouns" hidden></form>
	<form id="listing-request" method="POST" action="?/requestListing" hidden use:enhance></form>
{/if}
