<script lang="ts">
	import { Check, Copy } from '@lucide/svelte';
	import { type ComponentProps, onMount, tick, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import FormActions from '#lib/components/form/FormActions.svelte';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import { parseThemeCode, printThemeCode, readColor, tidyName, type Note } from '#lib/theme/code.ts';
	import { FACES, SITE_FACE } from '#lib/theme/faces.ts';
	import type { Misfit } from '#lib/theme/record.ts';
	import { completePalette, contrastProblems, CORNERS, DISPLAY_FONTS, nudge, ROLES, SCHEMES, SITE_PALETTES, type ContrastProblem, type Look, type Palette, type Role, type Scheme } from '#lib/theme/theme.ts';
	import { noteSentence, problemSentence, refusalSentence, ROLE_NAMES, SCHEME_NAMES } from '#lib/theme/words.ts';
	import LookPreview from './LookPreview.svelte';

	/**
	 * Dashboard → Look: the owner's look as swatches, a font, corners and theme code side by side, with their profile
	 * previewed in it. Every control rewrites the code, and the code, once typed, sets the controls. Publishing sends the
	 * code, which the server reads again, so what's published is only ever what the reader keeps. It's refused while a
	 * pair fails its contrast or the code has an error, and each failing pair has a Fix that moves that one color to the
	 * nearest shade that passes.
	 */
	let {
		current,
		profileCid,
		misfit = null,
		owner,
		did,
		form = null,
		guardNavigation
	}: {
		/** The look on their profile, or null while it uses the site's. */
		current: Look | null;
		profileCid: string;
		misfit?: Misfit;
		owner: { name: string; handle: string | null; avatarUrl: string | null; genres: string[] };
		did: string;
		form?: { error?: string; success?: string; reauth?: boolean; values?: { code?: string } } | null;
		/** Where the leave guard goes: the app's navigations, unless a harness drives its own. */
		guardNavigation?: ComponentProps<typeof FormActions>['guardNavigation'];
	} = $props();

	const id = $props.id();

	/** The site's own title face, which the font list starts with instead of listing it again. */
	const SITE_FONT = 'archivo-expanded';

	const ROLE_HEX = /^#[0-9a-f]{6}$/;

	const REQUIRED = new Set<Role>(['background', 'text', 'accent', 'onAccent']);

	/** The site's own look, which a new look starts from. */
	const siteLook = (): Look => ({ name: '', defaultScheme: 'dark', dark: { ...requiredOf('dark') }, light: { ...requiredOf('light') } });

	function requiredOf(scheme: Scheme) {
		const { background, text, accent, onAccent } = SITE_PALETTES[scheme];

		return { background, text, accent, onAccent };
	}

	// The editor's own copy: it starts from what the page loaded, or from the code a refused publish sent back, and goes
	// its own way from there.
	const initial = untrack(() => {
		const sent = form?.values?.code;
		const parsed = sent ? parseThemeCode(sent) : null;
		const first = parsed?.look ?? $state.snapshot(current) ?? siteLook();

		return { look: first, notes: parsed?.notes ?? [], code: sent ?? printThemeCode(first) };
	});

	let look = $state<Look>(initial.look);

	let code = $state(initial.code);

	let notes = $state<Note[]>(initial.notes);

	let editing = $state<Scheme>(initial.look[initial.look.defaultScheme] ? initial.look.defaultScheme : 'dark');

	let width = $state<'desktop' | 'phone'>('desktop');

	// On a phone the preview starts at a phone's width too.
	onMount(() => {
		if (matchMedia('(max-width: 1023px)').matches) width = 'phone';
	});

	let menuOpen = $state(false);

	/** Which of the form's two sends is on its way, for that button's label. */
	let sending = $state<'publish' | 'remove' | null>(null);

	const publishing = $derived(sending !== null);

	let copied = $state(false);

	/** A value a color field put back, and why, said under that field until the look next changes. */
	let refused = $state<{ role: Role; sentence: string } | null>(null);

	/**
	 * What a Fix did, or why a field put its value back, for screen readers. It's one region that stays on the page, since
	 * screen readers often miss a live region that arrives with its text.
	 */
	let said = $state('');

	let menuButton = $state<HTMLButtonElement>();

	/** Add or Remove for the second palette: pressing one swaps it for the other, which then takes focus. */
	let paletteButton = $state<HTMLButtonElement>();

	let problemList = $state<HTMLUListElement>();

	let publishButton = $state<HTMLButtonElement>();

	const palette = $derived(look[editing]);

	const full = $derived(palette && completePalette(palette));

	const problems = $derived(contrastProblems(look));

	const errors = $derived(notes.filter((note) => note.kind === 'error'));

	const ignored = $derived(notes.filter((note) => note.kind === 'ignored'));

	const both = $derived(Boolean(look.dark && look.light));

	const other = $derived<Scheme>(editing === 'dark' ? 'light' : 'dark');

	const blocked = $derived(problems.length > 0 || errors.length > 0 || misfit === 'record');

	const toFix = $derived(problems.length + errors.length);

	// The list itself isn't live: read out after every pause in typing, its Fix buttons and half-typed colors were noise.
	// The count goes in the status line instead, once it changes.
	let countSaid = untrack(() => toFix);

	$effect(() => {
		if (toFix === countSaid) return;
		countSaid = toFix;
		said = toFix ? `${toFix} ${toFix === 1 ? 'problem' : 'problems'} to fix.` : 'No problems left.';
	});

	/** After a control changes the look: the code is printed from it again, and the reader's notes no longer apply. */
	function changed() {
		code = printThemeCode(look);
		notes = [];
		refused = null;
		said = '';
	}

	function readCode(source: string) {
		const parsed = parseThemeCode(source);
		look = parsed.look;
		notes = parsed.notes;

		if (!look[editing]) editing = look.defaultScheme;
	}

	let typing: ReturnType<typeof setTimeout> | undefined;

	function typed() {
		clearTimeout(typing);
		typing = setTimeout(() => readCode(code), 250);
	}

	/** Sets a role from a swatch or its field, or says why the value can't be used and leaves the role as it was. */
	function setRole(target: Palette, role: Role, raw: string): string | null {
		const value = raw.trim();
		const kept = target[role] ?? 'Auto';

		if (!value) {
			if (REQUIRED.has(role)) return refusalSentence(role, 'empty', kept);
			delete target[role];
			changed();

			return null;
		}

		const read = readColor(value);

		if ('error' in read) return refusalSentence(role, { value, reason: read.error }, kept);
		target[role] = read.hex;
		changed();

		return null;
	}

	/** A field left with a value it can't use goes back to the role's color, with the reason under it. */
	function leaveField(target: Palette, role: Role, field: HTMLInputElement) {
		const sentence = setRole(target, role, field.value);

		if (!sentence) return;
		field.value = target[role] ?? '';
		refused = { role, sentence };
		said = `${sentence}.`;
	}

	async function addPalette() {
		look[other] = { ...requiredOf(other) };
		editing = other;
		changed();
		await tick();
		paletteButton?.focus();
	}

	async function removePalette() {
		// Read before editing moves, since `other` follows it.
		const [gone, kept] = [editing, other];
		delete look[gone];
		editing = kept;

		if (look.defaultScheme === gone) look.defaultScheme = kept;
		changed();
		await tick();
		paletteButton?.focus();
	}

	/** Moves the pair's color until it passes, then puts focus on the next Fix, or Publish once none are left. */
	async function fix({ scheme, fg, bg, min }: ContrastProblem, index: number) {
		const target = look[scheme];

		// The list comes from the look's own palettes, so the problem's is always there.
		if (target) {
			const roles = completePalette(target);
			target[fg] = nudge(roles[fg], roles[bg], min + 0.05);
		}

		editing = scheme;
		changed();
		await tick();
		const left = [...(problemList?.querySelectorAll('button') ?? [])];
		const next = left[Math.min(index, left.length - 1)] ?? publishButton;
		next?.focus();
		said = left.length ? `Fixed. ${left.length} more to fix.` : 'Fixed. Every pair passes.';
	}

	function load(entry: Look | null) {
		look = $state.snapshot(entry) ?? siteLook();
		editing = look[look.defaultScheme] ? look.defaultScheme : 'dark';
		menuOpen = false;
		menuButton?.focus();
		changed();
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(code);
			copied = true;
			setTimeout(() => (copied = false), 2000);
		} catch {
			copied = false;
		}
	}

	const closeMenu = (event: MouseEvent | KeyboardEvent) => {
		if (!menuOpen) return;

		if (event instanceof KeyboardEvent) {
			if (event.key !== 'Escape') return;
			menuOpen = false;
			menuButton?.focus();
		} else if (!(event.target instanceof Element && event.target.closest(`#${id}-load`))) menuOpen = false;
	};
</script>

<svelte:window onclick={closeMenu} onkeydown={closeMenu} />

<div class="flex flex-col gap-8">
	<div class="flex flex-wrap items-center justify-between gap-4">
		<h1 class="title-cursor text-page">Your look</h1>
		<div id="{id}-load" class="relative">
			<button bind:this={menuButton} type="button" class="btn-secondary" aria-expanded={menuOpen} aria-controls="{id}-menu" onclick={() => (menuOpen = !menuOpen)}>Load a saved look</button>
			{#if menuOpen}
				<ul id="{id}-menu" class="absolute end-0 top-full z-20 mt-1.5 grid min-w-56 gap-0.5 rounded-sm border border-line-strong bg-card p-1.5 shadow-lg max-sm:start-0 max-sm:end-auto">
					{#if current}
						<li><button type="button" class="flex min-h-10 w-full items-center justify-between gap-3 rounded-xs px-3 text-start hover:bg-raised" onclick={() => load(current)}>{current.name || 'Untitled look'}<span class="text-small text-muted">In use</span></button></li>
					{/if}
					<li><button type="button" class="flex min-h-10 w-full items-center rounded-xs px-3 text-start hover:bg-raised" onclick={() => load(null)}>The site’s look</button></li>
				</ul>
			{/if}
		</div>
	</div>

	<!-- A record anyone wrote may not fit its lexicon. Only the look can be fixed from here, by replacing or removing it. -->
	{#if misfit === 'record'}
		<p class="m-0 text-critical">Your profile record needs fixing before a look can be published. <a class="link" href="/@me?edit">Edit your profile</a></p>
	{:else if misfit === 'look'}
		<p class="m-0 text-critical">The look on your profile doesn’t fit the record format, so this starts from the site’s. Publish a new one or remove it.</p>
	{/if}

	<!-- The preview comes between the controls and Publish on a phone, and beside both on a wide screen. -->
	<div class="grid grid-cols-[minmax(0,1fr)] items-start gap-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
		<div class="flex flex-col gap-11">
			<section class="flex flex-col gap-4" aria-labelledby="{id}-colors">
				<h2 id="{id}-colors" class="text-heading">Colors</h2>
				<div class="flex flex-wrap items-center gap-2">
					<div class="flex gap-2" role="group" aria-label="Palette">
						{#each SCHEMES.filter((scheme) => look[scheme]) as scheme (scheme)}
							<button type="button" class="chip-toggle" aria-pressed={editing === scheme} onclick={() => (editing = scheme)}>{SCHEME_NAMES[scheme]}</button>
						{/each}
					</div>
					{#if look[other]}
						<button bind:this={paletteButton} type="button" class="btn-ghost btn-sm" onclick={removePalette}>Remove {SCHEME_NAMES[editing].toLowerCase()}</button>
					{:else}
						<button bind:this={paletteButton} type="button" class="btn-ghost btn-sm" onclick={addPalette}>Add a {SCHEME_NAMES[other].toLowerCase()} palette</button>
					{/if}
				</div>
				{#if palette && full}
					<div class="grid gap-2.5">
						{#each ROLES as role (role)}
							<div class="grid items-center gap-3" style:grid-template-columns="2.5rem minmax(0, 1fr) 7.5rem">
								<input type="color" class="size-10 cursor-pointer rounded-sm border border-line-strong bg-transparent p-0.5" value={full[role]} aria-label="{ROLE_NAMES[role]} color" oninput={(event) => setRole(palette, role, event.currentTarget.value)} />
								<label for="{id}-{role}">{ROLE_NAMES[role]}</label>
								<input id="{id}-{role}"
									class="input font-mono text-small"
									value={palette[role] ?? ''}
									placeholder={REQUIRED.has(role) ? undefined : 'Auto'}
									spellcheck="false"
									autocomplete="off"
									maxlength="32"
									aria-describedby={refused?.role === role ? `${id}-refused` : undefined}
									oninput={(event) => ROLE_HEX.test(event.currentTarget.value.trim().toLowerCase()) && setRole(palette, role, event.currentTarget.value)}
									onchange={(event) => leaveField(palette, role, event.currentTarget)}
								/>
							</div>
							{#if refused?.role === role}<p id="{id}-refused" class="m-0 text-small text-critical">{refused.sentence}.</p>{/if}
						{/each}
					</div>
				{/if}
			</section>

			<section class="flex flex-col gap-4" aria-labelledby="{id}-type">
				<h2 id="{id}-type" class="text-heading">Name, font and corners</h2>
				<div>
					<label class="label" for="{id}-name">Name</label>
					<input
						id="{id}-name"
						class="input"
						value={look.name}
						maxlength="64"
						oninput={(event) => {
							look.name = tidyName(event.currentTarget.value);
							changed();
						}}
					/>
				</div>
				<div>
					<label class="label" for="{id}-font">Title font</label>
					<!-- The site's own face is the first option, so its font isn't listed again. -->
					<select
						id="{id}-font"
						class="input"
						value={look.displayFont === SITE_FONT ? '' : (look.displayFont ?? '')}
						onchange={(event) => {
							const value = event.currentTarget.value;
							look.displayFont = DISPLAY_FONTS.find((font) => font === value);
							changed();
						}}
					>
						<option value="">{SITE_FACE.label}</option>
						{#each DISPLAY_FONTS.filter((font) => font !== SITE_FONT) as font (font)}<option value={font}>{FACES[font].label}</option>{/each}
					</select>
				</div>
				<div class="flex gap-2" role="group" aria-label="Corners">
					{#each CORNERS as corners (corners)}
						<button
							type="button"
							class="chip-toggle capitalize"
							aria-pressed={(look.corners ?? 'soft') === corners}
							onclick={() => {
								look.corners = corners;
								changed();
							}}>{corners}</button
						>
					{/each}
				</div>
			</section>

			<section class="flex flex-col gap-4" aria-labelledby="{id}-code">
				<div class="flex items-center justify-between gap-3">
					<h2 id="{id}-code" class="text-heading">Code</h2>
					<button type="button" class="btn-ghost btn-sm" onclick={copy}>
						{#if copied}<Check class="size-4" aria-hidden="true" />Copied{:else}<Copy class="size-4" aria-hidden="true" />Copy code{/if}
					</button>
				</div>
				<textarea bind:value={code} oninput={typed} aria-labelledby="{id}-code" aria-describedby="{id}-problems" spellcheck="false" rows="16" class="input resize-y p-3.5 font-mono text-small leading-relaxed" style:tab-size="2"></textarea>
				<ul bind:this={problemList} id="{id}-problems" class="m-0 grid list-none gap-2.5 p-0 text-small">
					{#each problems as problem, index (`${problem.scheme}-${problem.fg}-${problem.bg}`)}
						{@const sentence = `${id}-${problem.scheme}-${problem.fg}-${problem.bg}`}
						<li class="flex items-center justify-between gap-3">
							<span id={sentence}><span class="text-critical">{problemSentence(problem, both)}</span>.</span>
							<button type="button" class="btn-secondary btn-sm" aria-describedby={sentence} onclick={() => fix(problem, index)}>Fix</button>
						</li>
					{/each}
					{#each errors as note, index (index)}<li class="text-critical">{noteSentence(note)}.</li>{/each}
					{#each ignored as note, index (index)}<li class="text-muted">Ignored. {noteSentence(note)}.</li>{/each}
				</ul>
				<p role="status" class="sr-only">{said}</p>
			</section>
		</div>

		<aside class="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-below-header lg:row-span-2" aria-label="Preview">
			<div class="flex gap-2" role="group" aria-label="Preview width">
				<button type="button" class="chip-toggle" aria-pressed={width === 'desktop'} onclick={() => (width = 'desktop')}>Desktop</button>
				<button type="button" class="chip-toggle" aria-pressed={width === 'phone'} onclick={() => (width = 'phone')}>Phone</button>
			</div>
			<LookPreview {look} scheme={editing} {width} {owner} />
		</aside>

		<div class="flex flex-col gap-4">
			<!-- Its own form posts to sign-in, so it sits outside the publish form: forms can't nest. -->
			{#if form?.reauth && form.error}<SignInAgain {did} next="/dashboard/look" error={form.error} />{/if}
			<form
				method="POST"
				action="?/publish"
				use:enhance={({ action }) => {
					sending = action.search === '?/remove' ? 'remove' : 'publish';

					return async ({ update }) => {
						await update({ reset: false });
						sending = null;
					};
				}}
			>
				<input type="hidden" name="code" value={code} />
				<input type="hidden" name="swap" value={profileCid} />
				<FormActions {form} submitting={publishing} {guardNavigation}>
					<!-- A disabled button says nothing, and the problems are a preview's height up on a phone. -->
					{#if blocked}<p id="{id}-blocked" class="m-0 basis-full! text-end text-small text-muted">{misfit === 'record' ? 'Fix your profile record first.' : `Fix ${toFix === 1 ? 'the problem' : `the ${toFix} problems`} under Code to publish.`}</p>{/if}
					{#if current || misfit === 'look'}
						<button
							class="btn-ghost"
							formaction="?/remove"
							disabled={publishing}
							onclick={(event) => {
								if (!confirm('Remove your look? Your profile goes back to the site’s look.')) event.preventDefault();
							}}>{sending === 'remove' ? 'Removing' : 'Remove look'}</button
						>
					{/if}
					<button bind:this={publishButton} class="btn-primary" disabled={blocked || publishing} aria-describedby={blocked ? `${id}-blocked` : undefined}>{sending === 'publish' ? 'Publishing' : 'Publish'}</button>
				</FormActions>
			</form>
		</div>
	</div>
</div>
