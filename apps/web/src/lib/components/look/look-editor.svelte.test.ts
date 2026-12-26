import { flushSync, type ComponentProps } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { stubFormAction } from '#lib/testing/form-action.ts';
import { contrastProblems, PAIRS, type Look, type Palette } from '#lib/theme/theme.ts';
import { printThemeCode } from '#lib/theme/code.ts';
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
		accentSoft: '#003a44',
		surface: '#1a1a1a',
		textMuted: '#bdbdbd',
		art: '#000000'
	};

	return { ...base, [pair.fg]: base[pair.bg] };
}

describe('LookEditor', () => {
	afterEach(() => {
		vi.useRealTimers();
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

	it('adds the font a look uses to the page, once, with its Latin Extended letters, and none the site already serves', async () => {
		// Each face is its Latin subset and its Latin Extended one, so names like Łódź draw in it whole.
		const faces = (family: string) =>
			[...document.fonts].flatMap((face) =>
				face.family.replaceAll('"', '') === family ? [face.unicodeRange.split(',')[0]?.trim()] : []
			);

		const archivo = faces('Archivo Variable');
		await open({ ...nightShift, displayFont: 'archivo-condensed' });
		const font = page.getByRole('combobox', { name: 'Title font' });

		await font.selectOptions('Climate Crisis');
		await font.selectOptions('Anton');
		await font.selectOptions('Climate Crisis');

		await expect.poll(() => faces('Climate Crisis')).toEqual(['U+100-2BA', 'U+0-FF']);
		expect(faces('Anton')).toEqual(['U+100-2BA', 'U+0-FF']);
		expect(faces('Archivo Variable')).toEqual(archivo);
	});

	it('picks a color from the swatch, and puts back a value it can’t use, saying why under the field', async () => {
		await open(nightShift);
		const accent = page.getByRole('textbox', { name: 'Accent', exact: true });
		const background = page.getByRole('textbox', { name: 'Background', exact: true });
		const cards = page.getByRole('textbox', { name: 'Cards' });

		const leave = async (field: typeof accent, value: string) => {
			await field.fill(value);
			field.element().dispatchEvent(new Event('change', { bubbles: true }));
		};

		await page.getByLabelText('Accent color').fill('#123456');
		await expect.element(code).toHaveValue(expect.stringContaining('--accent: #123456;'));
		await expect.element(accent).toHaveValue('#123456');

		// Screen readers often miss a live region that arrives with its text, so the reason goes in one already there.
		const regions = new Set(document.querySelectorAll('[role="status"]'));
		await leave(accent, 'blurple');
		const announced = page.getByRole('status').filter({ hasText: 'blurple, not a color.' });
		await expect.element(announced).toHaveTextContent('blurple, not a color. Accent stays #123456.');
		expect(regions.has(announced.element())).toBe(true);
		await expect.element(accent).toHaveAccessibleDescription('blurple, not a color. Accent stays #123456.');
		await expect.element(accent).toHaveValue('#123456');
		await expect.element(page.getByLabelText('Accent color')).toHaveValue('#123456');

		await leave(background, '');
		await expect.element(page.getByText('Background can’t be empty, so it stays #14061f.').first()).toBeVisible();
		await expect.element(background).toHaveValue('#14061f');
		await expect.element(code).toHaveValue(expect.stringContaining('--background: #14061f;'));

		await leave(cards, 'rgba(0, 0, 0, 0.5)');
		await expect
			.element(page.getByText('rgba(0, 0, 0, 0.5), colors can’t be see-through. Cards stays Auto.').first())
			.toBeVisible();
		await expect.element(cards).toHaveValue('');
		await expect.element(code).not.toHaveValue(expect.stringContaining('--surface'));

		// The reason stays until the look next changes.
		await page.getByRole('button', { name: 'round' }).click();
		await expect.element(page.getByText('Cards stays Auto', { exact: false })).not.toBeInTheDocument();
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

	it('copies the code, and says so for two seconds', async () => {
		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		const copy = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
		await open(nightShift);

		// From the keyboard: a click() would advance the fake timers for as long as it takes, into the two seconds.
		page.getByRole('button', { name: 'Copy code' }).element().focus();
		await userEvent.keyboard('{Enter}');

		await expect.element(page.getByRole('button', { name: 'Copied' })).toBeVisible();
		expect(copy.mock.calls[0]?.[0]).toContain('--name: "Night Shift";');

		await vi.advanceTimersByTimeAsync(1999);
		await expect.element(page.getByRole('button', { name: 'Copied' })).toBeVisible();
		await vi.advanceTimersByTimeAsync(1);
		flushSync();
		// Looked up once, as expect.element would advance the timers until it's back.
		expect(page.getByRole('button', { name: 'Copy code' }).query()).not.toBeNull();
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

	it('announces how many problems stop publishing when the count changes, not the whole list', async () => {
		await open(nightShift);
		const list = document.getElementById(code.element().getAttribute('aria-describedby') ?? '');
		const status = page.getByRole('status').filter({ hasText: /problem/ });

		// The list is what the code box describes, but it isn't read out each time typing pauses.
		expect(list?.getAttribute('aria-live')).toBeNull();
		expect(list?.closest('[aria-live], [role="status"]')).toBeNull();
		// Opening says nothing: the count hasn't changed yet.
		await expect.element(page.getByRole('status').filter({ hasText: /problem/ })).not.toBeInTheDocument();

		await code.fill('--background: #ffffff;\n--text: #fefefe;\n--accent: #0055cc;\n--on-accent: #ffffff;');
		await expect.element(page.getByText('Text on background', { exact: false }).first()).toBeVisible();
		const count = page.getByRole('button', { name: 'Fix' }).all().length;
		await expect.element(status).toHaveTextContent(`${count} problems to fix.`);

		await code.fill(
			'--background: #ffffff;\n--text: #111111;\n--accent: #0055cc;\n--on-accent: #ffffff;\n--corners: wobbly;'
		);
		await expect.element(page.getByRole('status').filter({ hasText: '1 problem to fix.' })).toBeInTheDocument();

		await code.fill('--background: #ffffff;\n--text: #111111;\n--accent: #0055cc;\n--on-accent: #ffffff;');
		await expect.element(page.getByRole('status').filter({ hasText: 'No problems left.' })).toBeInTheDocument();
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

	it('puts focus on the next Fix, then on Publish, and says what each Fix did', async () => {
		await open({
			name: 'Dim',
			defaultScheme: 'dark',
			dark: { background: '#14061f', text: '#3a2a45', accent: '#2a1a35', onAccent: '#0a0a0f' }
		});
		const fixes = page.getByRole('button', { name: 'Fix' });
		const status = page.getByText(/^Fixed\./);
		const presses: { said: string; left: number; focus: Element | null; next: Element }[] = [];

		await expect.element(fixes.nth(1)).toBeVisible();

		while (fixes.all().length > 0 && presses.length < PAIRS.length) {
			await fixes.first().click();
			await expect.element(status).toBeInTheDocument();
			const next = fixes.all()[0]?.element() ?? publish.element();
			presses.push({
				said: status.element().textContent,
				left: fixes.all().length,
				focus: document.activeElement,
				next
			});
		}

		expect(presses.length).toBeGreaterThan(1);
		expect(presses.at(-1)?.left).toBe(0);
		expect(presses.map(({ said }) => said)).toEqual(
			presses.map(({ left }) => (left ? `Fixed. ${left} more to fix.` : 'Fixed. Every pair passes.'))
		);
		expect(presses.map(({ focus }) => focus)).toEqual(presses.map(({ next }) => next));
	});

	it('describes each Fix by the pair it fixes', async () => {
		const look: Look = { name: 'Broken', defaultScheme: 'dark', dark: breaking(PAIRS[0]) };
		const [problem] = contrastProblems(look);
		await open(look);

		await expect
			.element(page.getByRole('button', { name: 'Fix' }).first())
			.toHaveAccessibleDescription(`${problemSentence(problem, false)}.`);
	});

	it('gives focus back to the menu button when the menu closes on Escape or a load', async () => {
		await open(nightShift);
		const menu = page.getByRole('button', { name: 'Load a saved look' });

		await menu.click();
		page.getByRole('button', { name: 'The site’s look' }).element().focus();
		await userEvent.keyboard('{Escape}');
		expect(document.activeElement).toBe(menu.element());

		await menu.click();
		await page.getByRole('button', { name: 'The site’s look' }).click();
		expect(document.activeElement).toBe(menu.element());
	});

	it('lists the site’s title font once, as the site’s', async () => {
		await open({ ...nightShift, displayFont: 'archivo-expanded' });
		const font = page.getByRole('combobox', { name: 'Title font' });
		const labels = [...font.element().querySelectorAll('option')].map((option) => option.text);

		expect(labels.filter((label) => label.includes('Archivo Expanded'))).toEqual(['The site’s (Archivo Expanded)']);
		await expect.element(font).toHaveValue('');
	});

	it('puts Publish after the preview, so a phone scrolls past the look before publishing it', async () => {
		await open(nightShift);

		const order = page.getByTestId('look-preview').element().compareDocumentPosition(publish.element());
		expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
	});

	it('leaves the preview’s sample shows to the eye, and tells screen readers what it is', async () => {
		await open(nightShift);

		await expect.element(page.getByTestId('look-preview')).toHaveAttribute('aria-hidden', 'true');
		await expect
			.element(page.getByText('Your name, picture and genres in this look', { exact: false }))
			.toBeInTheDocument();
	});

	it('offers to remove a published look, asking first', async () => {
		const server = stubFormAction();
		const asked = vi.fn<() => boolean>(() => false);
		vi.stubGlobal('confirm', asked);
		await open(nightShift);
		const remove = page.getByRole('button', { name: 'Remove look' });

		await remove.click();
		expect(asked).toHaveBeenCalledOnce();
		expect(server.urls).toEqual([]);

		asked.mockReturnValue(true);
		await remove.click();
		await expect.poll(() => server.urls).toEqual([expect.stringContaining('?/remove')]);
		expect(server.sent[0]?.get('swap')).toBe('bafyreiprofile');
		await expect.element(page.getByRole('button', { name: 'Removing' })).toBeDisabled();
		await expect.element(publish).toBeDisabled();
		server.answer();
		await expect.element(remove).toBeEnabled();
	});

	it('has nothing to remove while the profile uses the site’s look', async () => {
		await open(null);

		await expect.element(publish).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Remove look' })).not.toBeInTheDocument();
	});

	it('puts focus on the button that replaces Add or Remove for the second palette', async () => {
		await open({ name: 'One', defaultScheme: 'dark', dark: nightShift.dark! });

		await page.getByRole('button', { name: 'Add a light palette' }).click();
		await expect.element(page.getByRole('button', { name: 'Remove light' })).toHaveFocus();

		await page.getByRole('button', { name: 'Remove light' }).click();
		await expect.element(page.getByRole('button', { name: 'Add a light palette' })).toHaveFocus();
	});

	it('says beside a disabled Publish what to fix first', async () => {
		await open(nightShift);
		await expect.element(publish).toHaveAccessibleDescription('');

		await code.fill(`${printThemeCode(nightShift)}\n--corners: wobbly;`);
		await expect.element(publish).toHaveAccessibleDescription('Fix the problem under Code to publish.');

		await code.fill('--background: #ffffff;\n--text: #fefefe;');
		await expect.element(publish).toHaveAccessibleDescription(/^Fix the \d+ problems under Code to publish\.$/);
		await expect.element(publish).toBeDisabled();
	});

	it('says a profile record that doesn’t fit needs fixing first, and keeps Publish off', async () => {
		await open(null, { misfit: 'record' });

		await expect
			.element(page.getByText('Your profile record needs fixing before a look can be published.', { exact: false }))
			.toBeVisible();
		await expect.element(page.getByRole('link', { name: 'Edit your profile' })).toHaveAttribute('href', '/@me?edit');
		await expect.element(publish).toBeDisabled();
		await expect.element(publish).toHaveAccessibleDescription('Fix your profile record first.');
		await expect.element(page.getByRole('button', { name: 'Remove look' })).not.toBeInTheDocument();
	});

	it('offers to replace or remove a look that doesn’t fit', async () => {
		await open(null, { misfit: 'look' });

		await expect
			.element(page.getByText('The look on your profile doesn’t fit the record format', { exact: false }))
			.toBeVisible();
		await expect.element(publish).toBeEnabled();
		await expect.element(page.getByRole('button', { name: 'Remove look' })).toBeVisible();
	});
});
