import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import GenreInput from './GenreInput.svelte';

const typed = () => page.getByRole('combobox', { name: 'Genres' });

const posted = (name = 'genres') => document.querySelector<HTMLInputElement>(`input[type=hidden][name=${name}]`)?.value;

const remove = (genre: string) => page.getByRole('button', { name: `Remove ${genre}` });

const said = () => page.getByRole('status').last();

/** Renders the picker labeled Genres. */
const show = (props: { value?: string; max?: number; name?: string; id?: string } = {}) =>
	render(GenreInput, { label: 'Genres', ...props });

describe('GenreInput', () => {
	it('adds the suggestion Enter picks, not what was typed', async () => {
		await show();

		await typed().fill('dub tech');
		await userEvent.keyboard('{Enter}');

		expect(posted()).toBe('dub techno');
		await expect.element(remove('dub techno')).toBeInTheDocument();
		await expect.element(typed()).toHaveValue('');
	});

	it('moves through the suggestions with the arrow keys and adds the one picked', async () => {
		await show({ value: 'techno, dub techno' });

		await typed().fill('tech');
		await userEvent.keyboard('{ArrowDown}');
		await expect.element(page.getByRole('option', { selected: true })).toMatchTextContent(/^afro tech/);
		await userEvent.keyboard('{Enter}');

		expect(posted()).toBe('techno, dub techno, afro tech');
	});

	it('adds a suggestion that is clicked', async () => {
		await show();

		await typed().fill('jung');
		await page.getByRole('option', { name: /^jungle/ }).click();

		expect(posted()).toBe('jungle');
		await expect.element(typed()).toHaveFocus();
	});

	it('keeps half-typed text out of the genres when the field loses focus', async () => {
		await show();

		await typed().fill('hou');
		await userEvent.tab();

		expect(posted()).toBe('');
		await expect.element(typed()).toHaveValue('hou');
		await expect.element(typed()).toHaveAttribute('aria-expanded', 'false');
	});

	it('suggests from the site’s own listbox, each genre with its family, never the browser’s list', async () => {
		await show();

		await typed().fill('hou');

		await expect.element(typed()).not.toHaveAttribute('list');
		await expect.element(typed()).toHaveAttribute('aria-expanded', 'true');
		await expect.element(page.getByRole('option', { name: /^house\s*House$/ })).toBeVisible();
		await expect.element(page.getByText('9 genres found. Use the arrow keys to pick one.')).toBeInTheDocument();
	});

	it('leaves picked genres out of the suggestions', async () => {
		await show({ value: 'dub techno' });

		await typed().fill('techn');

		await expect.element(page.getByRole('option', { name: /^techno/ })).toBeVisible();
		await expect.element(page.getByRole('option', { name: /^dub techno/ })).not.toBeInTheDocument();
	});

	it('offers what was typed as someone’s own genre, last', async () => {
		await show();

		await typed().fill('Lovers  Rock');
		await expect.element(page.getByRole('option').last()).toHaveTextContent('Add “lovers rock” as your own');
		await userEvent.keyboard('{ArrowUp}{Enter}');

		expect(posted()).toBe('lovers rock');
	});

	it('offers no genre of their own for a known one or one already picked', async () => {
		await show({ value: 'house' });

		const own = page.getByRole('option', { name: /as your own/ });

		await typed().fill('DnB');
		await expect.element(page.getByRole('option', { name: /^drum and bass/ })).toBeInTheDocument();
		expect(own.query()).toBeNull();
		await typed().fill('house');
		await expect.element(page.getByRole('option', { name: /^tech house/ })).toBeInTheDocument();
		expect(own.query()).toBeNull();
	});

	it('adds the highlighted suggestion on a comma', async () => {
		await show();

		await typed().fill('dub tech');
		await userEvent.keyboard(',');

		expect(posted()).toBe('dub techno');
		await expect.element(typed()).toHaveValue('');
	});

	it('adds what was typed on Enter once the list is closed, and says when it’s already picked', async () => {
		await show({ value: 'acid' });

		await typed().fill('jungle');
		await userEvent.keyboard('{Escape}{Enter}');
		expect(posted()).toBe('acid, jungle');

		await typed().fill('Acid');
		await userEvent.keyboard('{Enter}');
		expect(posted()).toBe('acid, jungle');
		await expect.element(said()).toHaveTextContent('acid is already picked.');
	});

	it('turns a pasted list into genres and keeps the unfinished end to type on', async () => {
		await show();

		await typed().fill('Techno,, dnb ,dub');

		expect(posted()).toBe('techno, drum and bass');
		await expect.element(typed()).toHaveValue('dub');
	});

	it('leaves Enter, comma and Backspace alone with nothing typed and nothing picked', async () => {
		await show();

		await typed().click();
		await userEvent.keyboard('{Enter},{Backspace}');

		expect(posted()).toBe('');
		await expect.element(typed()).toHaveFocus();
		await expect.element(typed()).toHaveAttribute('placeholder', 'Add a genre');
	});

	it('keeps focus on the tags after removing one, and in the text box after the last', async () => {
		await show({ value: 'house, techno, disco' });

		await remove('techno').click();
		await expect.element(remove('disco')).toHaveFocus();
		await userEvent.keyboard('{Enter}');
		await expect.element(remove('house')).toHaveFocus();
		await userEvent.keyboard('{Delete}');

		expect(posted()).toBe('');
		await expect.element(typed()).toHaveFocus();
	});

	it('makes the tags one Tab stop before the text box, and walks them with the arrow keys', async () => {
		await show({ value: 'house, techno, disco' });

		await userEvent.tab();
		await expect.element(remove('disco')).toHaveFocus();
		await userEvent.keyboard('{ArrowLeft}{ArrowLeft}{ArrowLeft}');
		await expect.element(remove('house')).toHaveFocus();
		await userEvent.keyboard('{ArrowRight}{a}');
		await expect.element(remove('techno')).toHaveFocus();
		await userEvent.tab();
		await expect.element(typed()).toHaveFocus();
		await userEvent.tab({ shift: true });
		await expect.element(remove('techno')).toHaveFocus();
		await userEvent.keyboard('{ArrowRight}{ArrowRight}');
		await expect.element(typed()).toHaveFocus();
	});

	it('lists the tags and says what was added and removed', async () => {
		await show({ value: 'house' });

		await expect.element(page.getByRole('list', { name: 'Picked genres' })).toBeInTheDocument();
		expect(page.getByRole('list', { name: 'Picked genres' }).getByRole('listitem').elements()).toHaveLength(1);

		await typed().fill('acid');
		await userEvent.keyboard('{Enter}');
		await expect.element(said()).toHaveTextContent('Added acid. 2 of 12.');

		await remove('house').click();
		await expect.element(said()).toHaveTextContent('Removed house. 1 of 12.');
	});

	it('goes to the last tag on Backspace in an empty box instead of removing it', async () => {
		await show({ value: 'house, techno' });

		await typed().fill('d');
		await userEvent.keyboard('{Backspace}{Backspace}');

		expect(posted()).toBe('house, techno');
		await expect.element(remove('techno')).toHaveFocus();
		await userEvent.keyboard('{Backspace}');

		expect(posted()).toBe('house');
		await expect.element(remove('house')).toHaveFocus();
	});

	it('keeps what was typed past the limit and says why it wasn’t added', async () => {
		await show({ value: 'house, techno', max: 2 });

		await expect.element(typed()).toHaveAccessibleDescription('2 of 2. Remove one to add another.');
		await typed().fill('disco');
		await expect.element(typed()).toHaveAttribute('aria-expanded', 'false');
		await userEvent.keyboard('{Enter}');

		expect(posted()).toBe('house, techno');
		await expect.element(typed()).toHaveValue('disco');
		await expect.element(said()).toHaveTextContent('2 of 2. Remove one to add another.');
	});

	it('refuses a genre too long to save, with an error on the field', async () => {
		await show();

		const long = 'deep hypnotic rolling warehouse techno with dub chords';

		await typed().fill(long);
		await userEvent.keyboard('{ArrowUp}{Enter}');

		expect(posted()).toBe('');
		await expect.element(typed()).toHaveAttribute('aria-invalid', 'true');
		await expect.element(typed()).toHaveAccessibleDescription('That genre is too long. Try a shorter name.');
		await expect.element(typed()).toHaveValue(long);

		await typed().fill('acid');
		await expect.element(typed()).toHaveAttribute('aria-invalid', 'false');
	});

	it('ties a hint that stays, with the count, to the text box', async () => {
		await show();

		await expect.element(typed()).toHaveAccessibleDescription('0 of 12. Pick a suggestion or add your own.');
		await typed().fill('acid');
		await userEvent.keyboard('{Enter}');
		await expect.element(typed()).toHaveAccessibleDescription('1 of 12. Pick a suggestion or add your own.');
	});

	it('suggests genres that go with the picks, and adds one with a click', async () => {
		await show({ value: 'techno, lovers rock' });

		const related = page.getByRole('group', { name: 'Goes with your picks' });

		expect(
			related
				.getByRole('button')
				.elements()
				.map((button) => button.textContent)
		).toEqual(['minimal', 'hard techno', 'industrial techno', 'acid', 'dub techno', 'melodic techno']);
		await related.getByRole('button', { name: 'Add acid' }).click();

		expect(posted()).toBe('techno, lovers rock, acid');
		await expect.element(related.getByRole('button', { name: 'Add dub techno' })).toHaveFocus();
	});

	it('suggests nothing to go with genres of their own', async () => {
		await show({ value: 'lovers rock' });

		await expect.element(page.getByRole('group', { name: 'Goes with your picks' })).not.toBeInTheDocument();
	});

	it('moves focus to the text box when the last related genre fills the limit', async () => {
		await show({ value: 'techno', max: 2 });

		await page.getByRole('button', { name: 'Add minimal' }).click();

		expect(posted()).toBe('techno, minimal');
		await expect.element(page.getByRole('group', { name: 'Goes with your picks' })).not.toBeInTheDocument();
		await expect.element(typed()).toHaveFocus();
	});

	it('posts under its own name and id', async () => {
		await show({ name: 'sounds', id: 'sounds', value: 'Hip Hop, hip-hop' });

		expect(posted('sounds')).toBe('hip-hop');
		await expect.element(typed()).toHaveAttribute('id', 'sounds');
	});
});
