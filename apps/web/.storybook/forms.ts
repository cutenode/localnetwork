import type { SubmitFunction } from '$app/forms';
import { enhanced } from '../src/lib/testing/submits.ts';

/**
 * `$app/forms` in stories (main.ts). Storybook's own stand-in never calls the form's submit callback, so no story could
 * show a form's pending state. This one awaits it as SvelteKit does and, unless it cancelled, hands the submit event to
 * the `enhanced` spy in place of posting. Nothing answers, so a submitted form stays pending, as it would while the
 * server works.
 */
export function enhance(form: HTMLFormElement, submit: SubmitFunction = () => {}) {
	const post = async (event: SubmitEvent) => {
		event.preventDefault();

		const { submitter } = event;
		const isButton = submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement;
		let cancelled = false;

		await submit({
			// A button's `formAction` falls back to the page's address, not its form's, so SvelteKit reads it only when
			// the button sets one.
			action: new URL(isButton && submitter.hasAttribute('formaction') ? submitter.formAction : form.action),
			formData: new FormData(form, submitter),
			formElement: form,
			controller: new AbortController(),
			submitter,
			cancel: () => {
				cancelled = true;
			}
		});

		if (!cancelled) enhanced(event);
	};

	// post prevents the default before its first await, while the browser is still dispatching the event.
	const listener = (event: SubmitEvent) => void post(event);

	form.addEventListener('submit', listener);

	return { destroy: () => form.removeEventListener('submit', listener) };
}
