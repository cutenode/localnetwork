import { formAction } from '@storybook/sveltekit/forms.mock';
import { expect, userEvent, within } from 'storybook/test';

/** What the one form a story submitted posts under each of `fields`, once Storybook's `formAction` was called once. */
export async function posted(...fields: string[]) {
	await expect(formAction).toHaveBeenCalledOnce();

	const [{ formData }] = formAction.mock.calls[0];

	return Object.fromEntries(fields.map((field) => [field, formData.getAll(field)]));
}

/** Presses the button named `name`, checks its form was submitted once, and returns what it posts under each of `fields`. */
export async function submit(canvasElement: HTMLElement, name: string | RegExp, ...fields: string[]) {
	await userEvent.click(within(canvasElement).getByRole('button', { name }));

	return posted(...fields);
}
