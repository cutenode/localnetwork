import type { ActionResult, enhance } from '$app/forms';

/**
 * Stands in for the page's server behind SvelteKit's enhance, which hands a form's submit function what was sent and
 * the answer: each send goes to `answer`, and what it gives back is handed on, or nothing when it gives none (an answer
 * still on its way). SvelteKit's own parsing of an answer needs a running app, which a component test or story doesn't
 * have.
 */
export function fakeEnhance(
	answer: (sent: { action: string; body: FormData }) => ActionResult | undefined
): typeof enhance {
	return (form, submit) => {
		const send = async (event: SubmitEvent) => {
			event.preventDefault();
			const action = new URL(form.action);
			const body = new FormData(form, event.submitter);

			const callback = await submit?.({
				action,
				formData: body,
				formElement: form,
				submitter: event.submitter,
				cancel: () => {},
				controller: new AbortController()
			});

			const result = answer({ action: form.action, body });

			if (!result) return;

			// SAFETY: the answers are what a page's `?/save` gives (savePage), whose refusals are the EditRefusals the
			// editor's submit asks for.
			await callback?.({ action, formData: body, formElement: form, update: async () => {}, result: result as never });
		};

		const listener = (event: SubmitEvent) => void send(event);
		form.addEventListener('submit', listener);

		return { destroy: () => form.removeEventListener('submit', listener) };
	};
}
