import { flushSync } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import ToolsPage from './+page.svelte';
import ToolPage from './[tool]/+page.svelte';
import GuidePage from './[tool]/docs/[page]/+page.svelte';
import HotCues, { LETTERS } from '#lib/components/tools/HotCues.svelte';
import { hotkeyTarget } from '#lib/hotkeys.svelte.ts';
import { loadFonts } from '#lib/testing/fonts.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { capture, cues, track } from '#lib/testing/tools.ts';
import { demoTrack, tools } from '#lib/tools/index.ts';
import type { Cue, InstallGuide, VisitorOs } from '#lib/tools/types.ts';
// Which row holds the tabs, and which capture is showing, is down to the site's classes.
import '../layout.css';

beforeEach(loadFonts);

const layout = { viewer: null, pendingRequests: 0, meta: PAGE_META };

const form = null;

const guides = [
	{ slug: 'readme', title: 'Overview' },
	{ slug: 'install', title: 'Installing localthing' },
	{ slug: 'player', title: 'The player' }
];

const renderTools = () =>
	render(ToolsPage, {
		params: {},
		form,
		data: {
			...layout,
			tools: [
				{
					id: 'localthing',
					name: 'localthing',
					pitch: 'A terminal app that keeps drives in sync.',
					look: 'rekordbox' as const,
					guide: '/tools/localthing/docs/readme',
					cues
				},
				{
					id: 'localother',
					name: 'localother',
					pitch: 'A Chrome extension for SoundCloud.',
					look: 'soundcloud' as const,
					guide: '/tools/localother/docs/overview',
					cues: [
						{ name: 'Marks', line: 'Marks what you have', capture: capture('The marks') },
						{ name: 'Text', line: 'Turns a playlist into text', capture: capture('The text view') },
						{ name: 'Downloads', line: 'Finds download links', capture: capture('The manager', { w: 800, h: 1160 }) },
						{ name: 'Tools', line: 'Opens from the toolbar', capture: capture('The menu') }
					]
				}
			],
			track
		}
	});

describe('/tools', () => {
	it('gives each tool its own section, saying once what it is, with its install and guides', async () => {
		await renderTools();
		await expect
			.element(page.getByRole('heading', { level: 1, name: 'From the crate to the booth.' }))
			.toBeInTheDocument();
		await expect.element(page.getByRole('heading', { level: 2, name: 'localthing' })).toBeInTheDocument();
		await expect.element(page.getByText('A terminal app that keeps drives in sync.')).toBeVisible();
		await expect.element(page.getByText('A Chrome extension for SoundCloud.')).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: 'Install localthing' }))
			.toHaveAttribute('href', '/tools/localthing#install');
		await expect
			.element(page.getByRole('link', { name: 'Guides for localother' }))
			.toHaveAttribute('href', '/tools/localother/docs/overview');
	});

	it('shows a rekordbox tool as hot cues on a track, its own letters from A', async () => {
		await renderTools();
		const deck = page.getByRole('region', { name: 'localthing' });

		await expect
			.element(deck.getByRole('img', { name: "localthing's hot cues on a track's waveform" }))
			.toBeInTheDocument();
		expect(
			deck
				.getByRole('tab')
				.elements()
				.map((tab) => tab.textContent?.replace(/\s+/g, ' ').trim())
		).toEqual(['A Sync', 'B Edit', 'C Check']);
		await expect.element(deck.getByRole('tab', { name: 'A Sync' })).toHaveAttribute('aria-selected', 'true');
	});

	it('picks a cue by its number only while focus is in its widget, and leaves digits typed elsewhere alone', async () => {
		await renderTools();
		const deck = page.getByRole('region', { name: 'localthing' });

		// Nothing focused: the digit isn't the widget's.
		await userEvent.keyboard('3');
		await expect.element(deck.getByRole('tab', { name: 'A Sync' })).toHaveAttribute('aria-selected', 'true');

		// In the other tool's menu.
		page.getByRole('region', { name: 'localother' }).getByRole('tab').first().element().focus();
		await userEvent.keyboard('2');
		await expect.element(deck.getByRole('tab', { name: 'A Sync' })).toHaveAttribute('aria-selected', 'true');

		const field = document.createElement('input');

		document.body.append(field);

		try {
			field.focus();
			await userEvent.keyboard('2');
			await expect.element(deck.getByRole('tab', { name: 'A Sync' })).toHaveAttribute('aria-selected', 'true');
			expect(field.value).toBe('2');
		} finally {
			field.remove();
		}

		deck.getByRole('tabpanel').element().focus();
		await userEvent.keyboard('3');
		await expect.element(deck.getByRole('tab', { name: 'C Check' })).toHaveAttribute('aria-selected', 'true');
		await expect.element(deck.getByText('Checks drives before a set.')).toBeVisible();
		// Past the last cue: nothing moves.
		await userEvent.keyboard('9');
		await expect.element(deck.getByRole('tab', { name: 'C Check' })).toHaveAttribute('aria-selected', 'true');
	});

	it("shows a SoundCloud tool as its own menu, in the menu's order, with its marks apart", async () => {
		await renderTools();
		const menu = page.getByRole('region', { name: 'localother' });

		expect(
			menu
				.getByRole('tab')
				.elements()
				.map((tab) => tab.querySelector('.font-semibold')?.textContent)
		).toEqual(['SoundCloud playlist to text', 'Manager']);
		await expect.element(menu.getByRole('img', { name: 'The text view' })).toBeVisible();
		await expect.element(menu.getByRole('img', { name: 'The marks' })).toBeVisible();
		await expect.element(menu.getByText(/^On SoundCloud itself, it ticks the tracks/)).toBeVisible();
		// The menu capture is the menu itself, so it isn't a row of its own.
		await expect.element(menu.getByRole('img', { name: 'The menu', includeHidden: true })).not.toBeInTheDocument();
	});

	it('moves down the menu with the arrow keys, wrapping, and picks a row by click', async () => {
		await renderTools();
		const menu = page.getByRole('region', { name: 'localother' });
		const row = (name: RegExp) => menu.getByRole('tab', { name });

		await row(/^Manager/).click();
		await expect.element(row(/^Manager/)).toHaveAttribute('aria-selected', 'true');
		await expect.element(menu.getByRole('img', { name: 'The manager' })).toBeVisible();
		await userEvent.keyboard('{ArrowDown}');
		await expect.element(row(/^SoundCloud playlist to text/)).toHaveFocus();
		await userEvent.keyboard('{End}');
		await expect.element(row(/^Manager/)).toHaveAttribute('aria-selected', 'true');
	});
});

const toolData = ({
	id = 'localthing',
	list = cues,
	analysis = track,
	ready,
	os
}: {
	id?: string;
	list?: [Cue, ...Cue[]];
	analysis?: Partial<typeof track>;
	ready?: InstallGuide;
	os?: VisitorOs;
} = {}) => ({
	...layout,
	tool: {
		id,
		name: id,
		kind: 'Terminal app for Mac',
		tagline: 'Does a thing.',
		summary: 'It does the thing well.',
		cues: list,
		install: {
			ready,
			source: {
				note: "There's no download yet.",
				steps: [{ text: 'Build it.', command: 'cargo install localthing' }, { text: 'Open it.' }]
			}
		}
	},
	os,
	track: { ...track, ...analysis },
	look: 'rekordbox' as const,
	others: [{ id: 'otherthing', name: 'otherthing', tagline: 'Does another thing.' }],
	sections: [{ title: 'Signing in', html: '<p>It never sees your <strong>password</strong>.</p>' }],
	guides
});

const renderTool = (analysis: Partial<typeof track> = track) =>
	render(ToolPage, { params: { tool: 'localthing' }, form, data: toolData({ analysis }) });

const renderCues = (list: [Cue, ...Cue[]]) =>
	render(ToolPage, { params: { tool: 'localthing' }, form, data: toolData({ list }) });

// An SVG no other test loads, so it isn't cached and settles only some time after it's picked.
const fresh = (name: string) =>
	`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"><title>${name}</title></svg>`)}`;

const tab = (name: string) => page.getByRole('tab', { name });

afterEach(async () => {
	document.documentElement.style.fontSize = '';
	vi.restoreAllMocks();
	vi.useRealTimers();
	await page.viewport(414, 896);
});

describe('/tools/[tool]', () => {
	it('opens on the first hot cue, with its line and its capture', async () => {
		await renderTool();
		await expect.element(page.getByRole('heading', { level: 1, name: 'localthing' })).toBeInTheDocument();
		await expect.element(page.getByRole('tab', { name: 'A Sync' })).toHaveAttribute('aria-selected', 'true');
		await expect.element(page.getByRole('tabpanel').getByRole('heading', { name: 'Sync' })).toBeInTheDocument();
		await expect.element(page.getByText('Keeps drives in sync.')).toBeInTheDocument();
		await expect.element(page.getByRole('img', { name: 'The drives view' })).toBeVisible();
		// Captures load only once their cue is picked.
		await expect
			.element(page.getByRole('img', { name: 'The library view', includeHidden: true }))
			.not.toBeInTheDocument();
	});

	it("shows a phone's capture on a phone, sized before it loads", async () => {
		await renderTool();
		const phone = document.querySelector('source[media="(width < 40rem)"]');

		expect(phone?.getAttribute('width')).toBe('780');
		expect(phone?.getAttribute('height')).toBe('1400');
	});

	it('still places its cues on a track with no analysis', async () => {
		await renderTool({ overview: undefined, phrases: [] });
		await expect
			.element(page.getByRole('img', { name: "localthing's hot cues on a track's waveform" }))
			.toBeInTheDocument();
		await page.getByRole('tab', { name: 'C Check' }).click();
		await expect.element(page.getByRole('img', { name: 'The check report' })).toBeVisible();
	});

	it('shows a cue, and swaps in its capture once it loads, when the cue is picked', async () => {
		await renderTool();
		await page.getByRole('tab', { name: 'B Edit' }).click();
		await expect.element(page.getByRole('tab', { name: 'B Edit' })).toHaveAttribute('aria-selected', 'true');
		await expect.element(page.getByText('Edits playlists on the drive.')).toBeInTheDocument();
		await expect.element(page.getByRole('img', { name: 'The library view' })).toBeVisible();
		// The first capture stays loaded, out of sight and out of the accessibility tree.
		await expect.element(page.getByRole('img', { name: 'The drives view' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('img', { name: 'The drives view', includeHidden: true })).toBeInTheDocument();
	});

	it('moves between cues with the arrow keys, Home, End and their numbers, like hot cue pads', async () => {
		await renderTool();
		await tab('A Sync').click();
		await userEvent.keyboard('{ArrowRight}');
		await expect.element(tab('B Edit')).toHaveFocus();
		await expect.element(tab('B Edit')).toHaveAttribute('aria-selected', 'true');
		await userEvent.keyboard('{End}');
		await expect.element(tab('C Check')).toHaveAttribute('aria-selected', 'true');
		await userEvent.keyboard('{ArrowRight}');
		await expect.element(tab('A Sync')).toHaveAttribute('aria-selected', 'true');
		await userEvent.keyboard('3');
		await expect.element(tab('C Check')).toHaveFocus();
		await userEvent.keyboard('{Home}');
		await expect.element(tab('A Sync')).toHaveAttribute('aria-selected', 'true');
		await userEvent.keyboard('{ArrowLeft}');
		await expect.element(tab('C Check')).toHaveAttribute('aria-selected', 'true');
		// A key that isn't a cue's leaves the pick where it is.
		await userEvent.keyboard('9');
		await expect.element(tab('C Check')).toHaveAttribute('aria-selected', 'true');
	});

	it('offers its captures as AVIF and WebP, with one fallback file for the rest', async () => {
		await renderTool();
		await expect.element(page.getByRole('img', { name: 'The drives view' })).toBeVisible();
		const types = [...document.querySelectorAll('source')].map((source) => source.type);

		expect(types).toEqual(['image/avif', 'image/webp', 'image/avif', 'image/webp']);
	});

	it('keeps the last capture up, dimmed and busy, until the next one loads', async () => {
		// Holds back the slow capture's load, as a slow network would, until the test lets it through.
		const held: HTMLImageElement[] = [];

		const hold = (event: Event) => {
			if (!(event.target instanceof HTMLImageElement) || event.target.alt !== 'The slow view') return;

			event.stopImmediatePropagation();
			held.push(event.target);
		};

		document.addEventListener('load', hold, true);

		try {
			await renderCues([
				cues[0],
				{ name: 'Slow', line: 'Takes its time', capture: capture('The slow view', { src: fresh('slow') }) }
			]);
			await tab('B Slow').click();
			await expect.element(page.getByText('Takes its time.')).toBeInTheDocument();
			await expect.poll(() => held.length).toBe(1);
			await expect.element(page.getByRole('tabpanel')).toHaveAttribute('aria-busy', 'true');
			await expect.element(page.getByRole('img', { name: 'The drives view' })).toBeVisible();
			await expect.element(page.getByRole('img', { name: 'The slow view' })).not.toBeInTheDocument();
		} finally {
			document.removeEventListener('load', hold, true);
		}

		held[0]?.dispatchEvent(new Event('load'));
		await expect.element(page.getByRole('img', { name: 'The slow view' })).toBeVisible();
		await expect.element(page.getByRole('img', { name: 'The drives view' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('tabpanel')).toHaveAttribute('aria-busy', 'false');
	});

	it("swaps in a capture that fails to load, so its alt text stands in for the last cue's capture", async () => {
		await renderCues([
			cues[0],
			{
				name: 'Broken',
				line: 'Never loads',
				capture: capture('The broken view', { src: 'data:image/png;base64,AAAA' })
			}
		]);
		await tab('B Broken').click();
		await expect.element(page.getByRole('img', { name: 'The broken view' })).toBeInTheDocument();
		await expect.element(page.getByRole('img', { name: 'The drives view' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('tabpanel')).toHaveAttribute('aria-busy', 'false');
	});

	it('starts loading a capture when a cue is pointed at, without picking it', async () => {
		await renderTool();
		await tab('C Check').hover();
		await expect.element(page.getByRole('img', { name: 'The check report', includeHidden: true })).toBeInTheDocument();
		await expect.element(tab('A Sync')).toHaveAttribute('aria-selected', 'true');
		await expect.element(page.getByRole('img', { name: 'The drives view' })).toBeVisible();
	});

	it("jumps to a cue by its letter, and keeps the pads' letters from the site's shortcuts", async () => {
		await renderTool();

		const targets: (string | null)[] = [];

		const shortcuts = (event: KeyboardEvent) =>
			targets.push(hotkeyTarget(event, { b: '/dashboard/bookings', c: '/djs', f: '/for/djs' }));

		await tab('A Sync').click();
		window.addEventListener('keydown', shortcuts);

		try {
			await userEvent.keyboard('c');
			await expect.element(tab('C Check')).toHaveFocus();
			await expect.element(tab('C Check')).toHaveAttribute('aria-selected', 'true');
			await userEvent.keyboard('{Shift>}B{/Shift}');
			await expect.element(tab('B Edit')).toHaveAttribute('aria-selected', 'true');
			// F is a pad past the last cue: nothing moves, and the site's F doesn't fire either.
			await userEvent.keyboard('f');
			await expect.element(tab('B Edit')).toHaveAttribute('aria-selected', 'true');
		} finally {
			window.removeEventListener('keydown', shortcuts);
		}

		expect(targets.filter(Boolean)).toEqual([]);
	});

	it("leaves the browser's own keys alone on a cue", async () => {
		await renderTool();
		const prevented: string[] = [];
		const watch = (event: KeyboardEvent) => event.defaultPrevented && prevented.push(event.key);

		await tab('A Sync').click();
		window.addEventListener('keydown', watch);

		try {
			await userEvent.keyboard('{Control>}2{/Control}');
			await userEvent.keyboard('{Meta>}c{/Meta}');
			await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}');
		} finally {
			window.removeEventListener('keydown', watch);
		}

		expect(prevented).toEqual([]);
		await expect.element(tab('A Sync')).toHaveAttribute('aria-selected', 'true');
	});

	it('starts on the first cue again on another tool', async () => {
		const { rerender } = await render(ToolPage, { params: { tool: 'localthing' }, form, data: toolData() });

		await tab('C Check').click();
		await expect.element(tab('C Check')).toHaveAttribute('aria-selected', 'true');
		await rerender({
			params: { tool: 'otherthing' },
			data: toolData({
				id: 'otherthing',
				list: [{ name: 'Solo', line: 'Does one thing', capture: capture('The only view') }]
			})
		});
		await expect.element(tab('A Solo')).toHaveAttribute('aria-selected', 'true');
		await expect.element(page.getByText('Does one thing.')).toBeInTheDocument();
	});

	it('lets the cue panel take focus', async () => {
		await renderTool();
		await expect.element(page.getByRole('tabpanel')).toHaveAttribute('tabindex', '0');
	});

	it("has one tab list at any width: a legend while the cues' names would collide, the names on the track once they fit", async () => {
		await renderTool();
		const list = () => page.getByRole('tablist').elements();

		await expect.element(tab('A Sync')).toHaveAttribute('id', expect.stringContaining('-key-'));
		expect(list()).toHaveLength(1);
		await page.viewport(1440, 900);
		await expect.element(tab('A Sync')).toHaveAttribute('id', expect.stringContaining('-tab-'));
		expect(list()).toHaveLength(1);
		// Text at 200%: the names would collide again.
		document.documentElement.style.fontSize = '32px';
		await expect.element(tab('A Sync')).toHaveAttribute('id', expect.stringContaining('-key-'));
		expect(list()).toHaveLength(1);
	});

	it('ends with a way back to Install and the other tools', async () => {
		await renderTool();
		await expect.element(page.getByRole('link', { name: 'Install it' })).toHaveAttribute('href', '#install');
		await expect
			.element(page.getByRole('list', { name: 'More tools' }).getByRole('link', { name: /otherthing/ }))
			.toHaveAttribute('href', '/tools/otherthing');
	});

	it('shows how to install it, its sections and its guides', async () => {
		await renderTool();
		await expect.element(page.getByRole('link', { name: 'How to install it' })).toHaveAttribute('href', '#install');
		await expect.element(page.getByRole('heading', { name: 'Install' })).toBeInTheDocument();
		await expect.element(page.getByText("There's no download yet.")).toBeInTheDocument();
		// Each step's command is a region of its own name, so two on a page aren't both "Code".
		await expect
			.element(page.getByRole('region', { name: 'Step 1 command', exact: true }))
			.toHaveTextContent('cargo install localthing');
		await expect.element(page.getByText('Open it.')).toBeInTheDocument();
		await expect.element(page.getByRole('heading', { name: 'Signing in' })).toBeInTheDocument();
		await expect.element(page.getByText('password')).toBeInTheDocument();
		const nav = page.getByRole('navigation', { name: 'Guides' });
		await expect
			.element(nav.getByRole('link', { name: 'Installing localthing', includeHidden: true }))
			.toHaveAttribute('href', '/tools/localthing/docs/install');
	});

	it('leads with the ready-made way, then building from source', async () => {
		const ready = {
			note: 'Version 1.0.0.',
			steps: [
				{
					text: 'Get it from the store.',
					link: { href: 'https://store.test/localthing', label: 'localthing in the store' }
				}
			]
		};

		await render(ToolPage, { params: { tool: 'localthing' }, form, data: toolData({ ready }) });
		const install = page.getByRole('region', { name: 'Install' });
		await expect.element(install.getByText('Version 1.0.0.')).toBeInTheDocument();
		await expect
			.element(install.getByRole('link', { name: 'localthing in the store' }))
			.toHaveAttribute('href', 'https://store.test/localthing');
		await expect.element(install.getByRole('heading', { name: 'Or build it from source' })).toBeInTheDocument();
		await expect.element(install.getByText('cargo install localthing')).toBeInTheDocument();

		const steps = install
			.getByRole('listitem')
			.elements()
			.map((item) => item.textContent);

		expect(steps[0]).toContain('Get it from the store.');
		expect(steps[1]).toContain('Build it.');
	});

	it('has no source heading while building from source is the only way', async () => {
		await renderTool();
		await expect.element(page.getByRole('heading', { name: 'Or build it from source' })).not.toBeInTheDocument();
	});
});

describe('/tools/[tool] with a command for each kind of computer', () => {
	const ready: InstallGuide = {
		note: 'Linux and Windows are experimental.',
		more: { href: '/tools/localthing/docs/install#platforms', label: 'What that means' },
		steps: [
			{
				text: 'Run the command for your computer in a terminal.',
				choices: [
					{
						label: 'macOS and Linux',
						for: ['macos', 'linux'],
						command: 'curl -LsSf https://get.test/localthing.sh | sh',
						where: 'It goes in ~/.local/bin.'
					},
					{
						label: 'Homebrew',
						command: 'brew install test/tap/localthing',
						where: "It goes in Homebrew's own folder."
					},
					{
						label: 'Windows',
						for: ['windows'],
						command: 'powershell -c "irm https://get.test/localthing.ps1 | iex"',
						where: 'It goes in %USERPROFILE%\\.local\\bin.'
					}
				],
				more: { href: '/tools/localthing/docs/install#updating', label: 'Updating and uninstalling' }
			},
			{ text: 'Set it up.', command: 'localthing setup' }
		]
	};

	const renderReady = (os?: VisitorOs) =>
		render(ToolPage, { params: { tool: 'localthing' }, form, data: toolData({ ready, os }) });

	const install = page.getByRole('region', { name: 'Install' });

	const command = install.getByRole('region', { name: 'Step 1 command', exact: true });

	it.each([
		[undefined, 'macOS and Linux'],
		['macos', 'macOS and Linux'],
		['linux', 'macOS and Linux'],
		['windows', 'Windows']
	] as const)('starts on the command for the system the browser runs on (%s: %s)', async (os, label) => {
		await renderReady(os);
		await expect.element(install.getByRole('radio', { name: label })).toBeChecked();
		await expect
			.element(command)
			.toHaveTextContent(ready.steps[0].choices!.find((choice) => choice.label === label)!.command);
	});

	it.each(ready.steps[0].choices!.map((choice) => [choice.label, choice]))(
		'copies the %s command alone, and says where it goes',
		async (label, choice) => {
			const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();

			await renderReady();
			await install.getByText(label, { exact: true }).click();
			await expect.element(command).toHaveTextContent(choice.command);
			await install.getByRole('button', { name: 'Copy' }).click();
			await expect.element(install.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
			expect(copy.mock.calls).toEqual([[choice.command]]);
			await expect.element(install.getByRole('listitem').first()).toMatchTextContent(choice.where);
			await expect
				.element(install.getByRole('link', { name: 'Updating and uninstalling' }))
				.toHaveAttribute('href', '/tools/localthing/docs/install#updating');
		}
	);

	it('stops saying Copied when the next copy is refused', async () => {
		vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValueOnce().mockRejectedValueOnce(new Error('denied'));
		// Held, so only the refusal can take Copied away: the second copy is from the keyboard and the check is one lookup,
		// as a click() or expect.element advances fake timers for as long as it runs.
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });

		await renderReady();
		await install.getByRole('button', { name: 'Copy' }).click();
		install.getByRole('button', { name: 'Copied' }).element().focus();
		await userEvent.keyboard('{Enter}');
		flushSync();

		expect(install.getByRole('button', { name: 'Copy' }).query()).not.toBeNull();
	});

	it('moves between the commands with the arrow keys, and takes the next command after', async () => {
		await renderReady();
		await install.getByText('macOS and Linux', { exact: true }).click();
		await userEvent.keyboard('{ArrowRight}');
		await expect.element(install.getByRole('radio', { name: 'Homebrew' })).toBeChecked();
		await expect.element(command).toHaveTextContent('brew install test/tap/localthing');
		await expect
			.element(install.getByRole('region', { name: 'Step 2 command', exact: true }))
			.toHaveTextContent('localthing setup');
	});

	it('links what experimental means, and the version by the install button', async () => {
		const data = toolData({ ready });

		await render(ToolPage, {
			params: { tool: 'localthing' },
			form,
			data: {
				...data,
				tool: {
					...data.tool,
					release: { href: '/tools/localthing/docs/changelog#100', label: 'Version 1.0.0' },
					status: 'Free, with installers.'
				}
			}
		});
		await expect
			.element(install.getByRole('link', { name: 'What that means' }))
			.toHaveAttribute('href', '/tools/localthing/docs/install#platforms');
		await expect
			.element(page.getByRole('link', { name: 'Version 1.0.0' }))
			.toHaveAttribute('href', '/tools/localthing/docs/changelog#100');
		await expect.element(page.getByText('Version 1.0.0. Free, with installers.')).toBeVisible();
	});

	it('fits a 375 pixel wide phone without scrolling sideways, on its longest command', async () => {
		await page.viewport(375, 812);
		await renderReady('windows');
		await expect.element(command).toBeVisible();
		expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(375);
	});
});

describe('every tool', () => {
	it('has a guide to lead with, for its Guides button', () => {
		for (const tool of tools) expect(tool.docs.length, tool.id).toBeGreaterThanOrEqual(1);
	});

	it('has a hot cue for at least one pad and at most every pad', () => {
		for (const tool of tools) {
			expect(tool.cues.length, tool.id).toBeGreaterThanOrEqual(1);
			expect(tool.cues.length, tool.id).toBeLessThanOrEqual(LETTERS.length);
		}
	});

	const overlap = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right;

	// Every width from a phone's to a wide screen's, at the site's text size and at 200%: wherever the
	// names show on the track, they're clear of each other and inside the row.
	it.each(['16px', '32px'])(
		"fits its cues' names on the track wherever they show, with text at %s",
		async (fontSize) => {
			document.documentElement.style.fontSize = fontSize;

			for (const tool of tools) {
				const { container, unmount } = await render(HotCues, { tool: tool.name, cues: tool.cues, track: demoTrack });

				await expect.element(page.getByRole('tablist')).toBeInTheDocument();

				let named = 0;

				for (let px = 320; px <= 1440 * 2; px += 16) {
					container.style.width = `${px}px`;
					const tabs = page.getByRole('tab').elements();

					if (!tabs[0]?.id.includes('-tab-')) continue;
					named++;

					const row = page.getByRole('tablist').element().getBoundingClientRect();

					const chips = tabs.map((chip) => chip.getBoundingClientRect());

					chips.forEach((chip, i) => {
						const at = `${tool.id} ${i} at ${px}px`;

						expect(chip.left, at).toBeGreaterThanOrEqual(row.left);
						expect(chip.right, at).toBeLessThanOrEqual(row.right + 0.5);
						expect(
							chips.slice(i + 1).some((other) => overlap(chip, other)),
							at
						).toBe(false);
					});
				}

				expect(named, tool.id).toBeGreaterThan(0);
				await unmount();
			}
		}
	);
});

describe('/tools/[tool]/docs/[page]', () => {
	const renderGuide = (slug: string, title: string, contents: { id: string; title: string }[] = []) =>
		render(GuidePage, {
			params: { tool: 'localthing', page: slug },
			form,
			data: {
				...layout,
				tool: { id: 'localthing', name: 'localthing' },
				doc: {
					slug,
					title,
					path: `apps/localthing/docs/${slug}.md`,
					html: '<h2 id="from-source">From source</h2><p>Run it.</p>'
				},
				contents,
				guides
			}
		});

	it('renders the guide, marks it in the guide list, and links its source', async () => {
		await renderGuide('install', 'Installing localthing');
		await expect.element(page.getByRole('heading', { level: 1, name: 'Installing localthing' })).toBeInTheDocument();
		await expect
			.element(page.getByRole('heading', { level: 2, name: 'From source' }))
			.toHaveAttribute('id', 'from-source');
		await expect
			.element(page.getByRole('link', { name: 'localthing', exact: true }))
			.toHaveAttribute('href', '/tools/localthing');
		await page.getByRole('button', { name: 'Guides: Installing localthing' }).click();
		await expect
			.element(page.getByRole('navigation', { name: 'Guides' }).getByRole('link', { name: 'Installing localthing' }))
			.toHaveAttribute('aria-current', 'page');
		await expect
			.element(page.getByRole('link', { name: 'apps/localthing/docs/install.md' }))
			.toHaveAttribute('href', 'https://github.com/cutenode/localnetwork/blob/main/apps/localthing/docs/install.md');
	});

	it('links the guides before and after it', async () => {
		await renderGuide('install', 'Installing localthing');
		const more = page.getByRole('navigation', { name: 'More guides' });
		await expect
			.element(more.getByRole('link', { name: 'Previous Overview' }))
			.toHaveAttribute('href', '/tools/localthing/docs/readme');
		await expect
			.element(more.getByRole('link', { name: 'Next The player' }))
			.toHaveAttribute('href', '/tools/localthing/docs/player');
	});

	it('links only the next guide from the first, and only the previous from the last', async () => {
		await renderGuide('readme', 'Overview');
		await expect.element(page.getByRole('link', { name: /^Previous/ })).not.toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: 'Next Installing localthing' })).toBeInTheDocument();
	});

	it('links no next guide from the last', async () => {
		await renderGuide('player', 'The player');
		await expect.element(page.getByRole('link', { name: 'Previous Installing localthing' })).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: /^Next/ })).not.toBeInTheDocument();
	});

	it('folds the guide list again on the next guide', async () => {
		const { rerender } = await renderGuide('install', 'Installing localthing');
		const fold = (name: string) => page.getByRole('button', { name });

		await fold('Guides: Installing localthing').click();
		await expect.element(fold('Guides: Installing localthing')).toHaveAttribute('aria-expanded', 'true');
		await rerender({
			params: { tool: 'localthing', page: 'player' },
			data: {
				...layout,
				tool: { id: 'localthing', name: 'localthing' },
				doc: { slug: 'player', title: 'The player', path: 'apps/localthing/docs/player.md', html: '<p>Play.</p>' },
				contents: [],
				guides
			}
		});
		await expect.element(fold('Guides: The player')).toHaveAttribute('aria-expanded', 'false');
	});

	it('opens on a list of its sections when it has one', async () => {
		await renderGuide('install', 'Installing localthing', [
			{ id: 'from-source', title: 'From source' },
			{ id: 'updating', title: "What's new" }
		]);
		const contents = page.getByRole('navigation', { name: 'On this page' });
		await expect.element(contents.getByRole('link', { name: 'From source' })).toHaveAttribute('href', '#from-source');
		await expect.element(contents.getByRole('link', { name: "What's new" })).toHaveAttribute('href', '#updating');
	});

	it('leaves the list out without one', async () => {
		await renderGuide('install', 'Installing localthing');
		await expect.element(page.getByRole('navigation', { name: 'On this page' })).not.toBeInTheDocument();
	});
});

describe('/tools/[tool] header', () => {
	it('says what installing it means today, by the install button', async () => {
		await render(ToolPage, {
			params: { tool: 'localthing' },
			form,
			data: {
				...layout,
				tool: {
					id: 'localthing',
					name: 'localthing',
					kind: 'Chrome extension',
					tagline: 'Does a thing.',
					summary: 'It does the thing well.',
					cues,
					install: { source: { steps: [{ text: 'Build it.' }] } },
					status: 'Free. No download yet.'
				},
				os: undefined,
				track,
				look: 'rekordbox',
				others: [],
				sections: [],
				guides
			}
		});
		await expect.element(page.getByRole('link', { name: 'How to install it' })).toBeInTheDocument();
		await expect.element(page.getByText('Free. No download yet.')).toBeVisible();
	});
});
