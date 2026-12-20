import type { ComponentProps } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { stubFormAction } from '#lib/testing/form-action.ts';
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
		current: look,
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
	afterEach(() => {
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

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

	it('loads the site’s look, or the one in use, from the menu', async () => {
		await open(nightShift);
		const name = page.getByRole('textbox', { name: 'Name' });

		await page.getByRole('button', { name: 'Load a saved look' }).click();
		await page.getByRole('button', { name: 'The site’s look' }).click();
		await expect.element(page.getByRole('textbox', { name: 'Background', exact: true })).toHaveValue('#07080d');
		await expect.element(name).toHaveValue('');

		await page.getByRole('button', { name: 'Load a saved look' }).click();
		await page.getByRole('button', { name: /^Night Shift/ }).click();
		await expect.element(name).toHaveValue('Night Shift');
	});

	it('holds back leaving with changes not published', async () => {
		const leaving = { guard: (_navigation: { willUnload: boolean; cancel: () => void }) => {} };

		const held = () => {
			let cancelled = false;
			leaving.guard({ willUnload: true, cancel: () => (cancelled = true) });

			return cancelled;
		};

		await open(nightShift, { guardNavigation: (guard) => (leaving.guard = guard) });
		expect(held()).toBe(false);

		await page.getByRole('button', { name: 'round' }).click();

		await expect.element(page.getByText('Unsaved changes')).toBeVisible();
		expect(held()).toBe(true);
	});

	it('writes the name, title font and corners into the code', async () => {
		await open(nightShift);

		await page.getByRole('textbox', { name: 'Name' }).fill('Back Room');
		await page.getByRole('combobox', { name: 'Title font' }).selectOptions('Anton');
		await page.getByRole('button', { name: 'square' }).click();

		await expect
			.element(code)
			.toHaveValue(expect.stringContaining('--name: "Back Room";\n--font: anton;\n--corners: square;'));
		await expect.element(page.getByRole('button', { name: 'square' })).toHaveAttribute('aria-pressed', 'true');

		await page.getByRole('combobox', { name: 'Title font' }).selectOptions('The site’s (Archivo Expanded)');
		await expect.element(code).not.toHaveValue(expect.stringContaining('--font'));
	});

	it('adds the font a look uses to the page, once, and none the site already serves', async () => {
		const faces = (family: string) =>
			[...document.fonts].filter((face) => face.family.replaceAll('"', '') === family).length;

		const archivo = faces('Archivo Variable');
		await open({ ...nightShift, displayFont: 'archivo-condensed' });
		const font = page.getByRole('combobox', { name: 'Title font' });

		await font.selectOptions('Climate Crisis');
		await font.selectOptions('Anton');
		await font.selectOptions('Climate Crisis');

		await expect.poll(() => faces('Climate Crisis')).toBe(1);
		expect(faces('Anton')).toBe(1);
		expect(faces('Archivo Variable')).toBe(archivo);
	});

	it('picks a color from the swatch, and keeps a required role or a value it can’t read', async () => {
		await open(nightShift);
		const background = page.getByRole('textbox', { name: 'Background', exact: true });

		await page.getByLabelText('Accent color').fill('#123456');
		await expect.element(code).toHaveValue(expect.stringContaining('--accent: #123456;'));

		await background.fill('');
		background.element().dispatchEvent(new Event('change', { bubbles: true }));
		await page.getByRole('textbox', { name: 'Cards' }).fill('not a color');
		page
			.getByRole('textbox', { name: 'Cards' })
			.element()
			.dispatchEvent(new Event('change', { bubbles: true }));

		await expect.element(code).toHaveValue(expect.stringContaining('--background: #14061f;'));
		await expect.element(code).not.toHaveValue(expect.stringContaining('--surface'));
	});

	it('switches palettes, and moves the default when its palette goes', async () => {
		await open(nightShift);
		const background = page.getByRole('textbox', { name: 'Background', exact: true });

		await page.getByRole('button', { name: 'Light', exact: true }).click();
		await expect.element(background).toHaveValue('#fff4f8');

		await page.getByRole('button', { name: 'Dark', exact: true }).click();
		await page.getByRole('button', { name: 'Remove dark' }).click();
		await expect.element(background).toHaveValue('#fff4f8');

		// Light stays the default once dark is back.
		await page.getByRole('button', { name: 'Add a dark palette' }).click();
		await expect.element(code).toHaveValue(expect.stringContaining('--default: light;'));
	});

	it('follows typed code to the palette it has', async () => {
		await open(nightShift);

		await code.fill('--default: light;\n--background: #ffffff;\n--text: #111111;');

		await expect.element(page.getByRole('textbox', { name: 'Background', exact: true })).toHaveValue('#ffffff');
		await expect
			.element(page.getByRole('button', { name: 'Light', exact: true }))
			.toHaveAttribute('aria-pressed', 'true');
	});

	it('closes the load menu on Escape or a click elsewhere', async () => {
		await open(nightShift);
		const menu = page.getByRole('button', { name: 'Load a saved look' });
		const site = page.getByRole('button', { name: 'The site’s look' });

		await menu.click();
		await userEvent.keyboard('{Escape}');
		await expect.element(site).not.toBeInTheDocument();

		await menu.click();
		await page.getByRole('heading', { name: 'Colors' }).click();
		await expect.element(site).not.toBeInTheDocument();
	});

	it('copies the code, and says so', async () => {
		const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
		await open(nightShift);

		await page.getByRole('button', { name: 'Copy code' }).click();

		await expect.element(page.getByRole('button', { name: 'Copied' })).toBeVisible();
		expect(copy.mock.calls[0]?.[0]).toContain('--name: "Night Shift";');
		await expect.element(page.getByRole('button', { name: 'Copy code' }), { timeout: 3000 }).toBeVisible();
	});

	it('stays on Copy code when the browser won’t copy', async () => {
		vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new Error('denied'));
		await open(nightShift);

		await page.getByRole('button', { name: 'Copy code' }).click();

		await expect.element(page.getByRole('button', { name: 'Copy code' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Copied' })).not.toBeInTheDocument();
	});

	it('previews the owner’s picture and genres', async () => {
		const avatarUrl = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
		await open(nightShift, { owner: { ...owner, avatarUrl, genres: ['Electro', 'Breaks'] } });
		const preview = page.getByTestId('look-preview');

		await expect.element(preview.getByText('Breaks')).toBeVisible();
		expect(preview.element().querySelector('img')?.getAttribute('src')).toBe(avatarUrl);
	});

	it('previews at a phone’s width or the column’s', async () => {
		await open(nightShift);
		const phone = page.getByRole('button', { name: 'Phone' });
		const desktop = page.getByRole('button', { name: 'Desktop' });

		// The test page is narrow enough that the preview may start at a phone's width.
		await desktop.click();
		await phone.click();
		await expect.element(phone).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByTestId('look-preview')).toHaveClass(/w-\[390px\]/);

		await desktop.click();
		await expect.element(desktop).toHaveAttribute('aria-pressed', 'true');
		await expect.element(page.getByTestId('look-preview')).not.toHaveClass(/w-\[390px\]/);
	});

	it('sends the code and the profile it swaps on, and says it’s publishing until the answer', async () => {
		const server = stubFormAction();
		await open(nightShift);

		await page.getByRole('button', { name: 'round' }).click();
		await publish.click();

		await expect.element(page.getByRole('button', { name: 'Publishing' })).toBeDisabled();
		expect(server.sent[0]?.get('code')).toContain('--corners: round;');
		expect(server.sent[0]?.get('swap')).toBe('bafyreiprofile');

		server.answer();
		await expect.element(publish).toBeEnabled();
	});

	it('announces what stops publishing as it changes', async () => {
		await open(nightShift);

		const list = document.getElementById(code.element().getAttribute('aria-describedby') ?? '');

		expect(list?.getAttribute('aria-live')).toBe('polite');
		await code.fill('--background: #ffffff;\n--text: #fefefe;');
		await expect.element(page.getByText('Text on background', { exact: false }).first()).toBeVisible();
		expect(list?.textContent).toContain('Text on background');
	});

	it('offers a fresh sign-in, outside the publish form, when the session ran out', async () => {
		await open(nightShift, { form: { error: 'Sign in again to change your look', reauth: true } });
		const signIn = page.getByRole('button', { name: 'Sign in again' });

		await expect.element(signIn).toBeVisible();
		// A form inside the publish form would be dropped by the HTML parser, its button then posting the publish form.
		const publishForm = publish.element().closest('form');
		expect(publishForm?.getAttribute('action')).toBe('?/publish');
		expect(publishForm?.contains(signIn.element())).toBe(false);
	});

	it('shows the code a refused publish sent back', async () => {
		await open(nightShift, {
			form: { error: 'Fix the code first.', values: { code: '--background: #003b6f;\n--corners: wobbly;' } }
		});

		await expect.element(code).toHaveValue(expect.stringContaining('wobbly'));
		await expect.element(page.getByText('Fix the code first.')).toBeVisible();
	});
});
