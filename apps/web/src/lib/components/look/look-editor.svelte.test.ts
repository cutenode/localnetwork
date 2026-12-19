import type { ComponentProps } from 'svelte';
import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { contrastProblems, PAIRS, type Look, type Palette } from '#lib/theme/theme.ts';
import { problemSentence } from '#lib/theme/words.ts';
import LookEditor from './LookEditor.svelte';

const owner = { name: 'Neon Tide', handle: 'neon.test', avatarUrl: null, genres: [] };

const nightShift: Look = {
	name: 'Night Shift',
	defaultScheme: 'dark',
	dark: { background: '#14061f', text: '#f5f7fb', accent: '#f0509a', onAccent: '#0a0a0f' },
	light: { background: '#fff4f8', text: '#1a0a14', accent: '#b0125b', onAccent: '#ffffff' }
};

const open = (look: Look | null, extra: Partial<ComponentProps<typeof LookEditor>> = {}) =>
	render(LookEditor, {
		saved: look ? [{ rkey: '3look', look }] : [],
		current: look ? '3look' : null,
		profileCid: 'bafyreiprofile',
		owner,
		did: 'did:plc:neon',
		guardNavigation: () => {},
		...extra
	});

const publish = page.getByRole('button', { name: 'Publish' });

const code = page.getByRole('textbox', { name: 'Code' });

/** A palette with one pair broken on purpose: each pair the page draws, made to fail by itself. */
function breaking(pair: (typeof PAIRS)[number]): Palette {
	const base: Palette = {
		background: '#101010',
		text: '#f5f5f5',
		accent: '#00e1ff',
		onAccent: '#000000',
		surface: '#1a1a1a',
		textMuted: '#bdbdbd',
		art: '#000000'
	};

	return { ...base, [pair.fg]: base[pair.bg] };
}

describe('LookEditor', () => {
	it('opens on the look in use, its code printed beside the controls', async () => {
		await open(nightShift);

		await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Night Shift');
		await expect.element(code).toHaveValue(expect.stringContaining('--background: #14061f;'));
		await expect.element(publish).toBeEnabled();
	});

	it('starts from the site’s look without one', async () => {
		await open(null);

		await expect.element(page.getByRole('textbox', { name: 'Background', exact: true })).toHaveValue('#07080d');
	});

	it.each(PAIRS.map((pair) => [`${pair.fg} on ${pair.bg}`, pair] as const))(
		'blocks publishing while %s fails, and Fix lets it through',
		async (_, pair) => {
			const look: Look = { name: 'Broken', defaultScheme: 'dark', dark: breaking(pair) };
			const problem = contrastProblems(look).find((each) => each.fg === pair.fg && each.bg === pair.bg);
			await open(look);

			if (!problem) throw new Error('the pair should fail');
			await expect.element(page.getByText(problemSentence(problem, false))).toBeVisible();
			await expect.element(publish).toBeDisabled();

			// Fix moves one color at a time, so it takes a press for each pair the broken color fails.
			for (let presses = 0; presses < PAIRS.length; presses++) {
				const fix = page.getByRole('button', { name: 'Fix' });

				if (fix.all().length === 0) break;
				await fix.first().click();
			}

			await expect.element(publish).toBeEnabled();
		}
	);

	it('names the palette of a failing pair when the look has both', async () => {
		await open({ ...nightShift, light: { ...nightShift.light!, text: '#f0f0f0' } });

		await expect.element(page.getByText('Text on background in Light is 1.0:1 and needs 4.5:1')).toBeVisible();
	});

	it('reads typed code into the controls, and lists what it ignored and what stops publishing', async () => {
		await open(nightShift);

		await code.fill('--background: #003b6f;\n--accent: #ff8a00;\nposition: fixed;\n--corners: wobbly;');

		await expect.element(page.getByRole('textbox', { name: 'Background', exact: true })).toHaveValue('#003b6f');
		await expect.element(page.getByText('Ignored. Line 3: position', { exact: false })).toBeVisible();
		await expect.element(page.getByText('Line 4: wobbly, corners are square, soft or round.')).toBeVisible();
		await expect.element(publish).toBeDisabled();
	});

	it('rewrites the code when a control changes, and leaves an optional role to work out by itself when cleared', async () => {
		await open(nightShift);
		const cards = page.getByRole('textbox', { name: 'Cards' });

		await cards.fill('#222222');
		await expect.element(code).toHaveValue(expect.stringContaining('--surface: #222222;'));

		await cards.fill('');
		cards.element().dispatchEvent(new Event('change', { bubbles: true }));
		await expect.element(code).not.toHaveValue(expect.stringContaining('--surface'));
	});

	it('adds and removes the second palette', async () => {
		await open({ name: 'One', defaultScheme: 'dark', dark: nightShift.dark });

		await page.getByRole('button', { name: 'Add a light palette' }).click();
		await expect.element(code).toHaveValue(expect.stringContaining('@light {'));

		await page.getByRole('button', { name: 'Remove light' }).click();
		await expect.element(code).not.toHaveValue(expect.stringContaining('@light'));
	});

	it('loads a saved look, or the site’s, from the menu', async () => {
		await render(LookEditor, {
			saved: [
				{ rkey: '3night', look: nightShift },
				{
					rkey: '3acid',
					look: {
						name: 'Acid rave',
						defaultScheme: 'dark',
						dark: { background: '#0a0f00', text: '#eaffd0', accent: '#b6ff00', onAccent: '#0a0f00' }
					}
				}
			],
			current: '3night',
			profileCid: 'bafyreiprofile',
			owner,
			did: 'did:plc:neon',
			guardNavigation: () => {}
		});

		await page.getByRole('button', { name: 'Load a saved look' }).click();
		await page.getByRole('button', { name: 'Acid rave' }).click();
		await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Acid rave');

		await page.getByRole('button', { name: 'Load a saved look' }).click();
		await page.getByRole('button', { name: 'The site’s look' }).click();
		await expect.element(page.getByRole('textbox', { name: 'Background', exact: true })).toHaveValue('#07080d');
	});

	it('shows the code a refused publish sent back', async () => {
		await open(nightShift, {
			form: { error: 'Fix the code first.', values: { code: '--background: #003b6f;\n--corners: wobbly;' } }
		});

		await expect.element(code).toHaveValue(expect.stringContaining('wobbly'));
		await expect.element(page.getByText('Fix the code first.')).toBeVisible();
	});
});
