<script lang="ts">
	import type { ComponentProps, Snippet } from 'svelte';
	import { enhance as enhanceForm } from '$app/forms';
	import PlacePicker from '#lib/components/PlacePicker.svelte';
	import EditMode from '#lib/components/edit/EditMode.svelte';
	import InlineText from '#lib/components/edit/InlineText.svelte';
	import PictureField from '#lib/components/edit/PictureField.svelte';
	import type { EditRefusal } from '#lib/components/edit/types.ts';
	import FormSection from '#lib/components/form/FormSection.svelte';
	import LinkFields from '#lib/components/form/LinkFields.svelte';
	import PerformerFields from '#lib/components/form/PerformerFields.svelte';
	import PromoterFields from '#lib/components/form/PromoterFields.svelte';
	import { fetchFindDjs, type FindDjsStanding } from '#lib/find-djs.ts';
	import { requestHref } from '#lib/requests.ts';
	import type { ProfileEditMode } from '#lib/server/profile-editor.ts';
	import type { ProfileFormValues } from '#lib/types.ts';

	/**
	 * A profile page in edit mode, for the person it's about: the page as everyone sees it (`page`, drawn as a signed-out
	 * visitor sees it while they view it as one), and with `editing` the same layout with each part as its field, every
	 * one the profile record holds. The sections a profile has on are boxes here, and the fields of one show while its
	 * box is ticked. A DJ's standing in Find DJs, and their request to be listed there, sit in the edit bar's menu.
	 * Editing, the page's load brings that standing; viewing, the menu asks for it when it opens. The menu needs
	 * scripts, so without them the editor shows it in the side column, where `#menu` links land. That request and
	 * allowing the form to change Bluesky pronouns are forms of their own, outside the page's form, which their controls
	 * reach with `form=`, and which post without scripts.
	 */
	let {
		edit,
		name,
		avatarUrl,
		form,
		page,
		enhance,
		fetchStanding = fetchFindDjs
	}: {
		edit: Partial<ProfileEditMode>;
		name: string;
		avatarUrl: string | null;
		/** The page's action data: a save, or a request to be listed, refused. */
		form?: Partial<EditRefusal> | null;
		page: Snippet<[visitor: boolean]>;
		/** How the page's form is sent: SvelteKit's, unless a story answers for the server. */
		enhance?: ComponentProps<typeof EditMode>['enhance'];
		/** Where a DJ's standing comes from while they view the page: `/api/find-djs`, unless a story answers for it. */
		fetchStanding?: () => Promise<FindDjsStanding>;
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

	let fetched: Promise<FindDjsStanding> | undefined;

	/** The standing editing loaded, else the one asked for the first time the menu showed it, asked again after a failure. */
	const standing = () =>
		edit.findDjs ??
		(fetched ??= fetchStanding().catch((cause: unknown) => {
			fetched = undefined;
			throw cause;
		}));

	const labels = { name: 'Name', alias: 'Alias', bio: 'Bio', pronouns: 'Pronouns', city: 'Based in', region: 'Region', country: 'Country', tagline: 'Tagline', genres: 'Sound' };
</script>

{#snippet findDjsRows(row: Snippet<[title: string, body: Snippet]>, known: FindDjsStanding)}
	{#if known.listedAt}
		{#snippet listed()}<span class="text-fg">Listed</span>{/snippet}
		{@render row('Find DJs', listed)}
	{:else if known.request}
		{@const request = known.request}
		{#snippet asked()}<a class="link" href={requestHref(request)}>See your request</a>{/snippet}
		{@render row('Find DJs', asked)}
	{:else}
		{#snippet unlisted()}<span class="text-muted">Not listed</span>{/snippet}
		{@render row('Find DJs', unlisted)}
		<div class="flex flex-col gap-2 pb-1.5">
			<label class="label" for="listing-message">Note to staff <span class="font-normal text-fg-subtle">(optional)</span></label>
			<textarea id="listing-message" class="input py-2" name="message" maxlength="2000" rows="2" form="listing-request"></textarea>
			{#if listingError}<p class="text-small text-critical">{listingError}</p>{/if}
			<button class="btn-secondary btn-sm self-start" form="listing-request">Ask to be listed</button>
		</div>
	{/if}
{/snippet}

{#snippet findDjs(row: Snippet<[title: string, body: Snippet]>)}
	{#await standing()}
		{#snippet checking()}<span class="text-muted">Checking</span>{/snippet}
		{@render row('Find DJs', checking)}
	{:then known}
		{@render findDjsRows(row, known)}
	{:catch}
		{#snippet failed()}<span class="text-muted">Couldn't check. Reopen to try again</span>{/snippet}
		{@render row('Find DJs', failed)}
	{/await}
{/snippet}

{#snippet plainRow(title: string, body: Snippet)}
	<p class="flex items-center justify-between gap-4 text-small"><span class="text-label text-muted">{title}</span>{@render body()}</p>
{/snippet}

<EditMode subject={edit.subject} can={edit.can} role={edit.role} editing={edit.editing} version={edit.version ?? ''} signedOut={edit.signedOut} unsupported={edit.unsupported} {name} status="listed" {labels} form={refusal} menu={edit.listable ? findDjs : undefined} {enhance}>
	{#snippet children(view)}
		{#if view.editing && editor}
			<div class="border-b border-line">
				<div class="container-page flex flex-col gap-5 py-10 sm:flex-row sm:items-end sm:py-14">
					<div id="avatar"><PictureField src={avatarUrl} error={view.error('avatar')} readonly={view.busy} /></div>
					<div class="flex min-w-0 flex-1 flex-col gap-3">
						<h1 class="text-title">
							<InlineText name="name" label="Name" required placeholder="Your name" value={view.value('name', values.name ?? '')} error={view.error('name')} readonly={view.busy} class="text-title" />
						</h1>
						{#if performer}
							<div class="sm:max-w-80">
								<label class="label" for="alias">Alias <span class="font-normal text-fg-subtle">(optional)</span></label>
								<input id="alias" class="input" name="alias" aria-describedby="alias-hint" value={view.value('alias', values.alias ?? '')} maxlength="64" placeholder="The name you play under" readonly={view.busy} />
								<p id="alias-hint" class="hint">Shows in place of your name wherever you're billed.</p>
							</div>
						{/if}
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
				</div>

				<aside class="flex min-w-0 flex-col gap-6">
					{#if edit.findDjs}
						<!-- The bar's menu needs scripts, so without them Find DJs is here, and a link to `#menu` lands on it. -->
						<noscript>
							<section id="menu" aria-labelledby="find-djs" class="card flex flex-col gap-3 p-5">
								<h2 id="find-djs" class="section-title">Find DJs</h2>
								{@render findDjsRows(plainRow, edit.findDjs)}
							</section>
						</noscript>
					{/if}
					<section aria-labelledby="where" class="card flex flex-col gap-3 p-5">
						<h2 id="where" class="section-title">Where</h2>
						<PlacePicker {values} geocoder={editor.geocoder} required={false} label="Based in" />
						{#if promoter}<PromoterFields {values} geocoder={editor.geocoder} />{/if}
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

<!-- Outside the page's form, which can't hold another; their controls above join them with `form=`. -->
{#if editor}<form id="allow-pronouns" method="POST" action="?/allowPronouns" hidden></form>{/if}
{#if edit.listable}<form id="listing-request" method="POST" action="?/requestListing" hidden use:enhanceForm></form>{/if}
