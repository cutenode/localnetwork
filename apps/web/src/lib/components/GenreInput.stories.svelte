<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import { phone } from '#lib/testing/viewports.ts';
	import GenreInput from './GenreInput.svelte';

	const { Story } = defineMeta({ title: 'Patterns/Genre input', component: GenreInput, tags: ['autodocs'] });

	const many = 'house, deep house, techno, dub techno, electro, breaks, jungle, footwork, ambient, disco';

	const twelve = `${many}, acid, minimal`;

	type Play = { canvasElement: HTMLElement };

	/** Two genres the way someone would add them: one picked from the list with Enter, one typed and ended with a comma. */
	const typeTwo = async ({ canvasElement }: Play) => {
		const canvas = within(canvasElement);

		await userEvent.type(canvas.getByLabelText('Genres'), 'dub tech{Enter}Techno,');
		await expect(canvas.getByRole('button', { name: 'Remove dub techno' })).toBeVisible();
		await expect(canvas.getByRole('button', { name: 'Remove techno' })).toBeVisible();
	};

	/** The list as someone types: each genre with its family, and their own last. */
	const searching = async ({ canvasElement }: Play) => {
		const canvas = within(canvasElement);

		await userEvent.type(canvas.getByLabelText('Genres'), 'hou');
		await expect(canvas.getByRole('option', { name: /^house/ })).toBeVisible();
		await expect(canvas.getByRole('option', { name: 'Add “hou” as your own' })).toBeVisible();
	};

	/** The second suggestion, reached with the arrow keys. */
	const arrowed = async ({ canvasElement }: Play) => {
		const canvas = within(canvasElement);

		await userEvent.type(canvas.getByLabelText('Genres'), 'tech{ArrowDown}');
		await expect(canvas.getByRole('option', { selected: true })).toHaveTextContent('afro tech');
	};

	/** Three genres fit on one 40 px row, as tall as a text input, at either width, and each remove button is a 44 px target. */
	const fits = async ({ canvasElement }: Play) => {
		const canvas = within(canvasElement);
		const field = canvas.getByLabelText('Genres').closest('.input');

		await expect(field?.getBoundingClientRect().height).toBe(40);

		for (const button of canvas.getAllByRole('button', { name: /^Remove/ })) {
			await expect(button.getBoundingClientRect()).toMatchObject({ width: 44, height: 44 });
		}
	};

	/** Backspace in the empty text box goes to the last tag's remove button instead of removing it. */
	const backspace = async ({ canvasElement }: Play) => {
		const canvas = within(canvasElement);

		await userEvent.type(canvas.getByLabelText('Genres'), '{Backspace}');
		await expect(canvas.getByRole('button', { name: 'Remove electro' })).toHaveFocus();
	};

	/** At the limit, what was typed stays in the box and the hint says why it isn't added. */
	const oneTooMany = async ({ canvasElement }: Play) => {
		const canvas = within(canvasElement);

		await userEvent.type(canvas.getByLabelText('Genres'), 'gqom{Enter}');
		await expect(canvas.queryByRole('button', { name: 'Remove gqom' })).toBeNull();
		await expect(canvas.getByLabelText('Genres')).toHaveValue('gqom');
		await expect(canvas.getByLabelText('Genres')).toHaveAccessibleDescription('12 of 12. Remove one to add another.');
	};

	/** A genre longer than a profile takes is refused with an error instead of looking saved. */
	const tooLong = async ({ canvasElement }: Play) => {
		const canvas = within(canvasElement);

		await userEvent.type(canvas.getByLabelText('Genres'), 'deep hypnotic rolling warehouse techno with dub chords{Enter}');
		await expect(canvas.getByLabelText('Genres')).toHaveAttribute('aria-invalid', 'true');
		await expect(canvas.getByLabelText('Genres')).toHaveAccessibleDescription('That genre is too long. Try a shorter name.');
	};
</script>

{#snippet field(value: string, max?: number)}
	<div class="max-w-xl">
		<GenreInput label="Genres" {value} {max} />
	</div>
{/snippet}

<Story name="Empty" asChild>{@render field('')}</Story>

<Story name="Typing genres" play={typeTwo} asChild>{@render field('')}</Story>

<Story name="Searching" play={searching} asChild>{@render field('techno, dub techno, electro')}</Story>

<Story name="Picking with the arrow keys" play={arrowed} asChild>{@render field('techno, dub techno, electro')}</Story>

<Story name="With genres" play={fits} asChild>{@render field('techno, dub techno, electro')}</Story>

<Story name="Backspace to the tags" play={backspace} asChild>{@render field('techno, dub techno, electro')}</Story>

<Story name="Own genres only" asChild>{@render field('lovers rock, gamelan')}</Story>

<Story name="At the limit" play={oneTooMany} asChild>{@render field(twelve)}</Story>

<Story name="Too long" play={tooLong} asChild>{@render field('techno')}</Story>

<Story name="Phone" globals={phone} asChild>{@render field(many)}</Story>
