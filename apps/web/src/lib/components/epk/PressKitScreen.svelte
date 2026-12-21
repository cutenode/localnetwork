<script lang="ts">
	import { ArrowLeft, ExternalLink, KeyRound, Pencil } from '@lucide/svelte';
	import type { ComponentProps } from 'svelte';
	import { page } from '$app/state';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import type { DjActivity } from '#lib/dj.ts';
	import {
		type EpkAccessState,
		type EpkConflictView,
		type EpkContent,
		type EpkDraftStatus,
		type EpkFormValues,
		type EpkView,
		kitLinks
	} from '#lib/epk.ts';
	import type { AccountView } from '#lib/types.ts';
	import EpkEditor from './EpkEditor.svelte';
	import PressKitPage, { type KitPerformer } from './PressKitPage.svelte';

	/** What the editor opens on (press-kit-pages.ts editorPage). */
	type Editor = {
		epk: EpkView | null;
		title: string;
		draft: { status: EpkDraftStatus; updatedAt: string } | null;
		others: { author: AccountView; updatedAt: string }[];
		values: EpkFormValues;
		waiting: number;
		notice: string | null;
	};

	/** The press kit as published, for anyone (press-kit-pages.ts publishedKit and KitOwner). */
	type View = {
		epk: EpkView;
		access: EpkAccessState;
		content: EpkContent | null;
		performer: KitPerformer;
		dj: DjActivity[] | Promise<DjActivity[]>;
		inquiryHref: string | null;
	};

	/**
	 * One of a DJ's press kits (see PressKitPage), or its editor in its place for the people who manage it, opened with
	 * `?edit`. `href` is the DJ's profile, which its press kits' links go by. `form` is what the editor's last save came
	 * back with.
	 */
	let {
		name,
		href,
		mixesHref,
		editor,
		view,
		viewerDid,
		form
	}: {
		name: string;
		href: string;
		mixesHref: string;
		editor: Editor | null;
		view: View | null;
		viewerDid?: string;
		form?: (ComponentProps<typeof EpkEditor>['form'] & { values?: EpkFormValues; conflicts?: EpkConflictView[] }) | null;
	} = $props();

	const links = $derived(kitLinks(href));

	const rkey = $derived(page.params.rkey ?? '');
</script>

{#if editor}
	<div class="mx-auto flex w-full max-w-208 flex-col gap-8 px-4 py-10 sm:px-8">
		<a href={links.list} class="menu-link inline-flex w-fit items-center gap-1.5 text-small"><ArrowLeft class="size-4" />Press kits</a>
		<div class="flex flex-wrap items-end justify-between gap-4">
			<div class="flex min-w-0 flex-col gap-2">
				<p class="m-0 eyebrow text-fg-subtle">{name}</p>
				<h1 class="m-0 text-title font-semibold break-words">{editor.title}</h1>
			</div>
			{#if editor.epk}
				<div class="flex flex-wrap gap-2">
					<a class="btn-secondary btn-sm" href={links.access(editor.epk.rkey)}><KeyRound class="size-4" />Access{#if editor.waiting}<span class="pill bg-acc-soft text-accent">{editor.waiting}</span>{/if}</a>
					<a class="btn-secondary btn-sm" href={links.view(editor.epk.rkey)}><ExternalLink class="size-4" />View</a>
				</div>
			{/if}
		</div>
		{#if editor.notice && !form}<p role="status" class="notice notice-ok m-0">{editor.notice}</p>{/if}
		{#if form?.reauth && form.error && viewerDid}<SignInAgain did={viewerDid} next={links.edit(rkey)} error={form.error} />{/if}
		<EpkEditor
			{name}
			form={form?.error ? form : null}
			values={form?.values ?? editor.values}
			photoBase="{links.view(rkey)}/photos"
			editHref={mixesHref}
			draft={editor.draft}
			others={editor.others}
			published={!!editor.epk}
			conflicts={form?.conflicts}
			query="edit&"
		/>
	</div>
{:else if view}
	<PressKitPage
		epk={view.epk}
		content={view.content}
		access={view.access}
		performer={view.performer}
		base={links.view(view.epk.rkey)}
		back={{ href: links.home, label: `${name}'s press kits` }}
		askHref={`/dashboard/access/${view.epk.rkey}`}
		dj={view.dj}
		inquiryHref={view.access.kind === 'manager' ? null : view.inquiryHref}
	>
		{#snippet actions()}
			{#if view.access.kind === 'manager'}
				<a class="btn-secondary btn-sm" href={links.edit(view.epk.rkey)}><Pencil class="size-4" />Edit</a>
				<a class="btn-secondary btn-sm" href={links.access(view.epk.rkey)}><KeyRound class="size-4" />Access</a>
			{/if}
		{/snippet}
	</PressKitPage>
{/if}
