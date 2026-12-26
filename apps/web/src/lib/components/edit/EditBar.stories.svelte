<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, userEvent, within } from 'storybook/test';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import EditBarFrame from './EditBarFrame.svelte';

	/**
	 * Edit mode in each of its states (docs/edit-mode.md), on a small act page: every state at 1280px in the dark
	 * palette and at 390px in the light one.
	 */
	const { Story } = defineMeta({
		title: 'Patterns/Edit mode',
		component: EditBarFrame,
		parameters: {
			layout: 'fullscreen'
		}
	});

	/** Presses `name` and checks the frame is still drawn: the frame's buttons do nothing, so only the press is the test. */
	const press =
		(name: string) =>
		async ({ canvasElement }: { canvasElement: HTMLElement }) => {
			await userEvent.click(within(canvasElement).getByRole('button', { name }));
			await expect(within(canvasElement).getByRole('region', { name: 'Edit this page' })).toBeInTheDocument();
		};

	/** Checks `text` shows whole on its one line, which the bar cuts with an ellipsis when it runs out of room. */
	const showsWhole =
		(text: RegExp) =>
		async ({ canvasElement }: { canvasElement: HTMLElement }) => {
			await document.fonts.ready;
			const line = within(canvasElement).getByText(text);
			await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth);
		};

	/** The light palette (packages/tokens/theme.css), which applies under a `light` class on the root. */
	const light = () => {
		document.documentElement.classList.add('light');

		return () => document.documentElement.classList.remove('light');
	};
</script>

<Story name="View" args={{}} globals={desktop} tags={['desktop-only']} />

<Story name="View, phone, light" args={{}} globals={phone} beforeEach={light} />

<Story name="Opening the editor" args={{ activity: 'opening' }} globals={desktop} tags={['desktop-only']} />

<Story name="Opening the editor, phone, light" args={{ activity: 'opening' }} globals={phone} beforeEach={light} />

<Story name="Editor failed to load" args={{ activity: 'open-failed' }} globals={desktop} tags={['desktop-only']} />

<Story name="Editor failed to load, phone, light" args={{ activity: 'open-failed' }} globals={phone} beforeEach={light} />

<Story name="Editing, nothing changed" args={{ phase: 'edit', dirty: false }} globals={desktop} tags={['desktop-only']} />

<Story name="Editing, nothing changed, phone, light" args={{ phase: 'edit', dirty: false }} globals={phone} beforeEach={light} />

<Story name="Unsaved" args={{ phase: 'edit', dirty: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Unsaved, phone, light" args={{ phase: 'edit', dirty: true }} globals={phone} beforeEach={light} />

<Story name="Saving" args={{ phase: 'edit', dirty: true, activity: 'saving' }} globals={desktop} tags={['desktop-only']} />

<Story name="Saving, phone, light" args={{ phase: 'edit', dirty: true, activity: 'saving' }} globals={phone} beforeEach={light} />

<Story name="Saved" args={{ toast: 'Saved' }} globals={desktop} tags={['desktop-only']} />

<Story name="Saved, phone, light" args={{ toast: 'Saved' }} globals={phone} beforeEach={light} />

<Story name="Refused field" args={{ phase: 'edit', dirty: true, activity: 'failed', refused: 'Give it a name' }} globals={desktop} tags={['desktop-only']} />

<Story name="Refused field, phone, light" args={{ phase: 'edit', dirty: true, activity: 'failed', refused: 'Give it a name' }} globals={phone} beforeEach={light} />

<Story name="Save failed" args={{ phase: 'edit', dirty: true, activity: 'failed' }} globals={desktop} tags={['desktop-only']} />

<Story name="Save failed, phone, light" args={{ phase: 'edit', dirty: true, activity: 'failed' }} globals={phone} beforeEach={light} />

<Story
	name="Conflict"
	args={{ phase: 'edit', dirty: true, activity: 'conflict' }}
	globals={desktop}
	tags={['desktop-only']}
	play={async ({ canvasElement }) => {
		const theirs = within(canvasElement).getByRole('radio', { name: /^Theirs/ });
		await userEvent.click(theirs);
		await expect(theirs).toBeChecked();
	}}
/>

<Story name="Conflict, phone, light" args={{ phase: 'edit', dirty: true, activity: 'conflict' }} globals={phone} beforeEach={light} />

<Story name="Sign-in ran out on load" args={{ signedOut: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Sign-in ran out on load, phone, light" args={{ signedOut: true }} globals={phone} beforeEach={light} />

<Story name="Sign-in ran out on save" args={{ phase: 'edit', dirty: true, activity: 'reauth' }} globals={desktop} tags={['desktop-only']} />

<Story name="Sign-in ran out on save, phone, light" args={{ phase: 'edit', dirty: true, activity: 'reauth' }} globals={phone} beforeEach={light} />

<Story name="Account's server doesn't allow editing" args={{ unsupported: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Account's server doesn't allow editing, phone, light" args={{ unsupported: true }} globals={phone} beforeEach={light} play={showsWhole(/server doesn.t allow/)} />

<Story name="Leaving with changes" args={{ phase: 'edit', dirty: true, leaving: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Leaving with changes, phone, light" args={{ phase: 'edit', dirty: true, leaving: true }} globals={phone} beforeEach={light} />

<Story name="View as visitor" args={{ phase: 'visitor' }} globals={desktop} tags={['desktop-only']} />

<Story name="View as visitor, phone, light" args={{ phase: 'visitor' }} globals={phone} beforeEach={light} />

<Story name="Discarded" args={{ toast: 'Changes discarded', undo: true }} globals={desktop} tags={['desktop-only']} play={press('Undo')} />

<Story name="Discarded, phone, light" args={{ toast: 'Changes discarded', undo: true }} globals={phone} beforeEach={light} />

<Story name="Draft" args={{ phase: 'edit', status: 'draft', dirty: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Draft, phone, light" args={{ phase: 'edit', status: 'draft', dirty: true }} globals={phone} beforeEach={light} />

<Story name="Draft missing a name" args={{ phase: 'edit', status: 'draft', dirty: false, empty: true, missing: ['a name'], refused: 'Give it a name to publish' }} globals={desktop} tags={['desktop-only']} />

<Story name="Draft missing a name, phone, light" args={{ phase: 'edit', status: 'draft', dirty: false, empty: true, missing: ['a name'], refused: 'Give it a name to publish' }} globals={phone} beforeEach={light} />

<Story name="Published" args={{ status: 'unlisted', toast: 'Published' }} globals={desktop} tags={['desktop-only']} />

<Story name="Published, phone, light" args={{ status: 'unlisted', toast: 'Published' }} globals={phone} beforeEach={light} />

<Story name="Menu" args={{ menu: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Menu, phone, light" args={{ menu: true }} globals={phone} beforeEach={light} />

<Story name="Menu while editing a draft" args={{ phase: 'edit', status: 'draft', dirty: true, menu: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Menu while editing a draft, phone, light" args={{ phase: 'edit', status: 'draft', dirty: true, menu: true }} globals={phone} beforeEach={light} play={press('Discard')} />

<Story name="Menu while editing a draft, nothing changed, phone, light" args={{ phase: 'edit', status: 'draft', dirty: false, menu: true }} globals={phone} beforeEach={light} play={press('Done')} />

<Story name="Staff, view" args={{ role: 'staff', status: 'unlisted', menu: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Staff, view, phone, light" args={{ role: 'staff', status: 'unlisted', menu: true }} globals={phone} beforeEach={light} play={async ({ canvasElement }) => {
		await userEvent.click(within(canvasElement).getAllByRole('link', { name: 'Edit as staff' })[0]);
		await expect(within(canvasElement).getByText('Everything here is logged as staff')).toBeVisible();
	}} />

<Story name="Staff, editing" args={{ role: 'staff', phase: 'edit', dirty: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Staff, editing, phone, light" args={{ role: 'staff', phase: 'edit', dirty: true }} globals={phone} beforeEach={light} />

<Story name="Staff who are its people, menu" args={{ role: 'owner-staff', menu: true }} globals={desktop} tags={['desktop-only']} />

<Story name="Staff who are its people, menu, phone, light" args={{ role: 'owner-staff', menu: true }} globals={phone} beforeEach={light} />
