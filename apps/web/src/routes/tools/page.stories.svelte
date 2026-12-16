<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import HotCues, { lookOf } from '#lib/components/tools/HotCues.svelte';
	import { PAGE_META } from '#lib/testing/page-meta.ts';
	import { phone } from '#lib/testing/viewports.ts';
	import { demoTrack, findTool, installShown, tools } from '#lib/tools/index.ts';
	import type { VisitorOs } from '#lib/tools/types.ts';
	import Layout from '../+layout.svelte';
	import ToolsPage from './+page.svelte';
	import ToolPage from './[tool]/+page.svelte';
	import GuidePage from './[tool]/docs/[page]/+page.svelte';
	import { page } from '$app/state';

	/**
	 * The live Tools pages: the real layout around the real pages, fed the real tools, their captures
	 * and the demo track's waveform. The tool pages leave out their Markdown sections, which only the
	 * server renders.
	 */
	const { Story } = defineMeta({
		title: 'Patterns/Tools',
		parameters: { layout: 'fullscreen' },
		beforeEach() {
			page.url = new URL('https://localnetwork.computer/tools');
		}
	});

	const layout = { viewer: null, pendingRequests: 0, meta: PAGE_META };

	// As the page's load sends them.
	const toolsData = {
		...layout,
		tools: tools.map(({ id, name, pitch, cues, docs }) => ({ id, name, pitch, cues, look: lookOf(id), guide: `/tools/${id}/docs/${docs[0]?.slug}` })),
		track: demoTrack
	};

	/** Homebrew's command, picked from the installers' switch, is the only one shown. */
	const picksHomebrew = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const install = within(canvasElement.querySelector<HTMLElement>('#install') ?? canvasElement);

		await userEvent.click(install.getByText('Homebrew', { selector: 'label' }));
		await expect(install.getByRole('radio', { name: 'Homebrew' })).toBeChecked();
		await expect(install.getByRole('region', { name: 'Step 1 command' })).toHaveTextContent(/^brew install cutenode\/tap\/locallibrary$/);
	};

	/** A number picks its cue while focus is in the tool's hot cues: 3 is C. Focus leaves after, as it was. */
	const numbersPick = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		const deck = canvasElement.querySelector<HTMLElement>('#locallibrary') ?? canvasElement;

		const panel = within(deck).getByRole('tabpanel');

		panel.focus();
		await userEvent.keyboard('3');
		await expect(within(deck).getByRole('tab', { name: /^C / })).toHaveAttribute('aria-selected', 'true');
		panel.blur();
	};

	const guides = (id: string) => (findTool(id)?.docs ?? []).map(({ slug, title }) => ({ slug, title }));

	// `ready`: the tool's release flag is on, so the page leads with its ready-made way to install it. `os`: the system the
	// visitor's browser says it runs on, which picks the installer shown first.
	const toolData = (id: string, ready = false, os?: VisitorOs) => {
		const tool = findTool(id) ?? tools[0];
		const { name, kind, tagline, summary, cues } = tool;

		const others = tools.filter((other) => other.id !== id).map((other) => ({ id: other.id, name: other.name, tagline: other.tagline }));

		return {
			...layout,
			tool: { id, name, kind, tagline, summary, cues, ...installShown(tool, () => ready) },
			os,
			track: demoTrack,
			look: lookOf(id),
			others,
			sections: [],
			guides: guides(id)
		};
	};

	// The second cue's capture never arrives: 192.0.2.1 is reserved for documentation, so nothing answers.
	// The first stays up, dimmed, and the panel says it's busy.
	const STALLED = 'http://192.0.2.1/capture.png';

	const stalled = tools[0].cues.map((cue, i) =>
		i === 1 ? { ...cue, capture: { alt: cue.capture.alt, picture: { sources: { webp: `${STALLED} 2560w` }, img: { ...cue.capture.picture.img, src: STALLED } } } } : cue
	);

	// A guide long enough to open on its sections, with a line under each.
	const contents = [
		{ id: 'the-managers-list', title: "The Manager's list" },
		{ id: 'where-each-track-downloads', title: 'Where each track downloads' },
		{ id: 'the-session-queue', title: 'The session queue' },
		{ id: 'download-gates', title: 'Download gates' },
		{ id: 'when-a-gate-needs-you', title: 'When a gate needs you' }
	];

	const guide = {
		...layout,
		tool: { id: 'localtoolbox', name: 'localtoolbox' },
		doc: {
			slug: 'downloads',
			title: 'Downloads and gates',
			path: 'apps/localtoolbox/docs/downloads.md',
			html: contents.map(({ id, title }) => `<h2 id="${id}">${title}</h2><p>Nothing goes on the list by itself. Open a SoundCloud playlist, Likes page or track page, scroll a long list to the end, then open the Manager.</p>`).join('')
		},
		contents,
		guides: guides('localtoolbox')
	};
</script>

{#snippet tools_()}
	<Layout data={layout} params={{}}><ToolsPage data={toolsData} params={{}} form={null} /></Layout>
{/snippet}

{#snippet tool(id: string, ready = false, os?: VisitorOs)}
	<Layout data={layout} params={{}}><ToolPage data={toolData(id, ready, os)} params={{ tool: id }} form={null} /></Layout>
{/snippet}

{#snippet loading()}
	<Layout data={layout} params={{}}><div class="container-page py-10"><HotCues tool={tools[0].name} cues={stalled} track={demoTrack} selected={1} /></div></Layout>
{/snippet}

{#snippet guidePage()}
	<Layout data={layout} params={{}}><GuidePage data={guide} params={{ tool: 'localtoolbox', page: 'downloads' }} form={null} /></Layout>
{/snippet}

<Story name="Tools" asChild play={numbersPick}>{@render tools_()}</Story>

<Story name="Tools on a phone" asChild globals={phone}>{@render tools_()}</Story>

<Story name="locallibrary" asChild>{@render tool('locallibrary')}</Story>

<Story name="locallibrary on a phone, cues in a legend" asChild globals={phone}>{@render tool('locallibrary')}</Story>

<Story name="localtoolbox" asChild>{@render tool('localtoolbox')}</Story>

<Story name="localtoolbox on a phone" asChild globals={phone}>{@render tool('localtoolbox')}</Story>

<Story name="locallibrary with its installers" asChild>{@render tool('locallibrary', true)}</Story>

<Story name="locallibrary with its installers, on a phone" asChild globals={phone}>{@render tool('locallibrary', true)}</Story>

<Story name="locallibrary with its installers, Homebrew picked" asChild play={picksHomebrew}>{@render tool('locallibrary', true)}</Story>

<Story name="locallibrary with its installers, on Windows" asChild>{@render tool('locallibrary', true, 'windows')}</Story>

<Story name="locallibrary with its installers, on Windows, on a phone" asChild globals={phone}>{@render tool('locallibrary', true, 'windows')}</Story>

<Story name="localtoolbox in the Chrome Web Store" asChild>{@render tool('localtoolbox', true)}</Story>

<Story name="localtoolbox in the Chrome Web Store, on a phone" asChild globals={phone}>{@render tool('localtoolbox', true)}</Story>

<Story name="A capture still loading" asChild>{@render loading()}</Story>

<Story name="A capture still loading, on a phone" asChild globals={phone}>{@render loading()}</Story>

<Story name="Guide" asChild>{@render guidePage()}</Story>

<Story name="Guide on a phone, guides folded" asChild globals={phone}>{@render guidePage()}</Story>
