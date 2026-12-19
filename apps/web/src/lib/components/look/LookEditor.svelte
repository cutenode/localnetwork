<script lang="ts">
	import { Check, Copy } from '@lucide/svelte';
	import { type ComponentProps, onMount, untrack } from 'svelte';
	import { enhance } from '$app/forms';
	import FormActions from '#lib/components/form/FormActions.svelte';
	import SignInAgain from '#lib/components/SignInAgain.svelte';
	import { parseThemeCode, printThemeCode, readColour, tidyName, type Note } from '#lib/theme/code.ts';
	import { FACES, SITE_FACE } from '#lib/theme/faces.ts';
	import { completePalette, contrastProblems, CORNERS, DISPLAY_FONTS, nudge, ROLES, SCHEMES, SITE_PALETTES, type ContrastProblem, type Look, type Role, type Scheme } from '#lib/theme/theme.ts';
	import { noteSentence, problemSentence, ROLE_NAMES, SCHEME_NAMES } from '#lib/theme/words.ts';
	import LookPreview from './LookPreview.svelte';
	import '#lib/theme/display-fonts.css';

	type Saved = { rkey: string; look: Look };

	/**
	 * Dashboard → Look: the owner's look as swatches, a font, corners and theme code side by side, with their profile
	 * previewed in it. Every control rewrites the code, and the code, once typed, sets the controls. Publishing sends the
	 * code, which the server reads again, so what's published is only ever what the reader keeps. It's refused while a
	 * pair fails its contrast or the code has an error, and each failing pair has a Fix that moves that one color to the
	 * nearest shade that passes.
	 */
	let {
		saved,
		current,
		profileCid,
		owner,
		did,
		form = null,
		guardNavigation
	}: {
		saved: Saved[];
		current: string | null;
		profileCid: string;
		owner: { name: string; handle: string | null; avatarUrl: string | null; genres: string[] };
		did: string;
		form?: { error?: string; success?: string; reauth?: boolean; values?: { code?: string } } | null;
		/** Where the leave guard goes: the app's navigations, unless a harness drives its own. */
		guardNavigation?: ComponentProps<typeof FormActions>['guardNavigation'];
	} = $props();

	const id = $props.id();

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
		const entry = saved.find((each) => each.rkey === current);
		const sent = form?.values?.code;
		const parsed = sent ? parseThemeCode(sent) : null;
		const first = parsed?.look ?? $state.snapshot(entry?.look) ?? siteLook();

		return { look: first, notes: parsed?.notes ?? [], code: sent ?? printThemeCode(first), rkey: entry?.rkey ?? null };
	});

	let look = $state<Look>(initial.look);

	let rkey = $state<string | null>(initial.rkey);

	let code = $state(initial.code);

	let notes = $state<Note[]>(initial.notes);

	let editing = $state<Scheme>(initial.look[initial.look.defaultScheme] ? initial.look.defaultScheme : 'dark');

	let width = $state<'desktop' | 'phone'>('desktop');

	// On a phone the preview starts at a phone's width too.
	onMount(() => {
		if (matchMedia('(max-width: 1023px)').matches) width = 'phone';
	});

	let menuOpen = $state(false);

	let publishing = $state(false);

	let copied = $state(false);

	const palette = $derived(look[editing]);

	const full = $derived(palette && completePalette(palette));

	const problems = $derived(contrastProblems(look));

	const errors = $derived(notes.filter((note) => note.kind === 'error'));

	const ignored = $derived(notes.filter((note) => note.kind === 'ignored'));

	const both = $derived(Boolean(look.dark && look.light));

	const other = $derived<Scheme>(editing === 'dark' ? 'light' : 'dark');

	const blocked = $derived(problems.length > 0 || errors.length > 0);

	/** After a control changes the look: the code is printed from it again, and the reader's notes no longer apply. */
	function changed() {
		code = printThemeCode(look);
		notes = [];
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

	function setRole(role: Role, raw: string) {
		const target = look[editing];

		if (!target) return;
		const value = raw.trim();

		if (!value) {
			if (REQUIRED.has(role)) return;
			delete target[role];
			changed();

			return;
		}

		const read = readColour(value);

		if (!('hex' in read)) return;
		target[role] = read.hex;
		changed();
	}

	function addPalette() {
		look[other] = { ...requiredOf(other) };
		editing = other;
		changed();
	}

	function removePalette() {
		const gone = editing;
		delete look[gone];
		editing = other;

		if (look.defaultScheme === gone) look.defaultScheme = other;
		changed();
	}

	function fix(problem: ContrastProblem) {
		const target = look[problem.scheme];

		if (!target) return;
		const roles = completePalette(target);
		target[problem.fg] = nudge(roles[problem.fg], roles[problem.bg], problem.min + 0.05);
		editing = problem.scheme;
		changed();
	}

	function load(entry: Saved | null) {
		look = $state.snapshot(entry?.look) ?? siteLook();
		rkey = entry?.rkey ?? null;
		editing = look[look.defaultScheme] ? look.defaultScheme : 'dark';
		menuOpen = false;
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

		if (event instanceof KeyboardEvent ? event.key === 'Escape' : !(event.target instanceof Element && event.target.closest(`#${id}-load`))) menuOpen = false;
	};

	const lookName = (entry: Saved) => entry.look.name || 'Untitled look';
</script>

<svelte:window onclick={closeMenu} onkeydown={closeMenu} />

<div class="flex flex-col gap-8">
	<div class="flex flex-wrap items-center justify-between gap-4">
		<h1 class="title-cursor text-page">Your look</h1>
		<div id="{id}-load" class="relative">
			<button type="button" class="btn-secondary" aria-expanded={menuOpen} aria-controls="{id}-menu" onclick={() => (menuOpen = !menuOpen)}>Load a saved look</button>
			{#if menuOpen}
				<ul id="{id}-menu" class="absolute end-0 top-full z-20 mt-1.5 grid min-w-56 gap-0.5 rounded-sm border border-line-strong bg-card p-1.5 shadow-lg max-sm:start-0 max-sm:end-auto">
					{#each saved as entry (entry.rkey)}
						<li><button type="button" class="flex min-h-10 w-full items-center justify-between gap-3 rounded-xs px-3 text-start hover:bg-raised" onclick={() => load(entry)}>{lookName(entry)}{#if entry.rkey === current}<span class="text-small text-muted">In use</span>{/if}</button></li>
					{/each}
					<li><button type="button" class="flex min-h-10 w-full items-center rounded-xs px-3 text-start hover:bg-raised" onclick={() => load(null)}>The site’s look</button></li>
				</ul>
			{/if}
		</div>
	</div>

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
						<button type="button" class="btn-ghost btn-sm" onclick={removePalette}>Remove {SCHEME_NAMES[editing].toLowerCase()}</button>
					{:else}
						<button type="button" class="btn-ghost btn-sm" onclick={addPalette}>Add a {SCHEME_NAMES[other].toLowerCase()} palette</button>
					{/if}
				</div>
				{#if palette && full}
					<div class="grid gap-2.5">
						{#each ROLES as role (role)}
							<div class="grid grid-cols-[2.5rem_minmax(0,1fr)_7.5rem] items-center gap-3">
								<input type="color" class="size-10 cursor-pointer rounded-sm border border-line-strong bg-transparent p-0.5" value={full[role]} aria-label="{ROLE_NAMES[role]} color" oninput={(event) => setRole(role, event.currentTarget.value)} />
								<label for="{id}-{role}">{ROLE_NAMES[role]}</label>
								<input
									id="{id}-{role}"
									class="input font-mono text-small"
									value={palette[role] ?? ''}
									placeholder={REQUIRED.has(role) ? undefined : 'Auto'}
									spellcheck="false"
									autocomplete="off"
									maxlength="32"
									oninput={(event) => ROLE_HEX.test(event.currentTarget.value.trim().toLowerCase()) && setRole(role, event.currentTarget.value)}
									onchange={(event) => setRole(role, event.currentTarget.value)}
								/>
							</div>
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
					<select
						id="{id}-font"
						class="input"
						value={look.displayFont ?? ''}
						onchange={(event) => {
							const value = event.currentTarget.value;
							look.displayFont = DISPLAY_FONTS.find((font) => font === value);
							changed();
						}}
					>
						<option value="">{SITE_FACE.label}</option>
						{#each DISPLAY_FONTS as font (font)}<option value={font}>{FACES[font].label}</option>{/each}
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
				<textarea bind:value={code} oninput={typed} aria-labelledby="{id}-code" aria-describedby="{id}-problems" spellcheck="false" rows="16" class="input resize-y p-3.5 font-mono text-small leading-relaxed [tab-size:2]"></textarea>
				<ul id="{id}-problems" class="m-0 grid list-none gap-2.5 p-0 text-small">
					{#each problems as problem (`${problem.scheme}-${problem.fg}-${problem.bg}`)}
						<li class="flex items-center justify-between gap-3">
							<span><span class="text-critical">{problemSentence(problem, both)}</span>.</span>
							<button type="button" class="btn-secondary btn-sm" onclick={() => fix(problem)}>Fix</button>
						</li>
					{/each}
					{#each errors as note, index (index)}<li class="text-critical">{noteSentence(note)}.</li>{/each}
					{#each ignored as note, index (index)}<li class="text-muted">Ignored. {noteSentence(note)}.</li>{/each}
				</ul>
			</section>

			<form
				method="POST"
				action="?/publish"
				use:enhance={() => {
					publishing = true;

					return async ({ update }) => {
						await update({ reset: false });
						publishing = false;
					};
				}}
			>
				<input type="hidden" name="code" value={code} />
				<input type="hidden" name="rkey" value={rkey ?? ''} />
				<input type="hidden" name="swap" value={profileCid} />
				{#if form?.reauth && form.error}<SignInAgain {did} next="/dashboard/look" error={form.error} />{/if}
				<FormActions {form} submitting={publishing} {guardNavigation}>
					<button class="btn-primary" disabled={blocked || publishing}>{publishing ? 'Publishing' : 'Publish'}</button>
				</FormActions>
			</form>
		</div>

		<aside class="flex min-w-0 flex-col gap-3.5 lg:sticky lg:top-below-header" aria-label="Preview">
			<div class="flex gap-2" role="group" aria-label="Preview width">
				<button type="button" class="chip-toggle" aria-pressed={width === 'desktop'} onclick={() => (width = 'desktop')}>Desktop</button>
				<button type="button" class="chip-toggle" aria-pressed={width === 'phone'} onclick={() => (width = 'phone')}>Phone</button>
			</div>
			<LookPreview {look} scheme={editing} {width} {owner} />
		</aside>
	</div>
</div>
