<script module lang="ts">
	import { defineMeta } from '@storybook/sveltekit';
	import { expect, within } from 'storybook/test';
	import { light } from '#lib/testing/light.ts';
	import { desktop, phone } from '#lib/testing/viewports.ts';
	import type { AddUnclaimedDjResponse, UnclaimedDjOption, UnclaimedDjsResponse } from '#lib/unclaimed-djs.ts';
	import UnclaimedDjPicker from './UnclaimedDjPicker.svelte';

	const djs: UnclaimedDjOption[] = [
		{
			uri: 'at://did:plc:root/computer.localnetwork.performer.unclaimed/3kkestrelaaaa',
			rkey: '3kkestrelaaaa',
			name: 'Kestrel',
			links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/kestrel-berlin' }],
			path: '/dj/3kkestrelaaaa/kestrel'
		},
		{
			uri: 'at://did:plc:root/computer.localnetwork.performer.unclaimed/3kkestrelbbbb',
			rkey: '3kkestrelbbbb',
			name: 'Kestrel',
			links: [],
			path: '/dj/3kkestrelbbbb/kestrel'
		}
	];

	const REFUSAL = 'Sign in to add a DJ';

	/** The lineup picker's way in for a DJ who isn't on Local Network: suggestions by name, a link that names one, adding. */
	const { Story } = defineMeta({
		title: 'Patterns/Unclaimed DJ picker',
		component: UnclaimedDjPicker,
		args: { party: 'at://did:plc:root/computer.localnetwork.space.party/3kparty', onpick: () => {}, oncancel: () => {} },
		// Answers /api/unclaimed-djs from the list above, so the stories never leave the page. Only "Kes" finds DJs by
		// name, only Kestrel's SoundCloud link names one, and adding "Taken" is refused as for someone signed out.
		beforeEach: () => {
			const real = window.fetch;
			window.fetch = async (input, init) => {
				const url = new URL(String(input), location.href);

				if (url.pathname !== '/api/unclaimed-djs') return real(input, init);

				if (init?.method === 'POST') {
					const isRefused = JSON.parse(String(init.body)).name === 'Taken';
					const body: AddUnclaimedDjResponse = isRefused ? { error: REFUSAL } : { dj: djs[0], reused: false };

					return Response.json(body, { status: isRefused ? 401 : 200 });
				}

				const byLink = url.searchParams.getAll('link').some((link) => link.includes('kestrel-berlin'));
				const byName = url.searchParams.get('q') === 'Kes';

				return Response.json({ djs: byLink ? [djs[0]] : byName ? djs : [] } satisfies UnclaimedDjsResponse);
			};

			return () => {
				window.fetch = real;
			};
		}
	});

	/** Types `text` into the field labelled `label`, then waits out the search's pause. */
	const typeInto = async (canvasElement: HTMLElement, label: string, text: string) => {
		const field = within(canvasElement).getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
		field.focus();
		field.value = text;
		field.dispatchEvent(new Event('input', { bubbles: true }));
		await new Promise((resolve) => setTimeout(resolve, 400));
	};

	const suggestions = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await typeInto(canvasElement, 'Name', 'Kes');
		await expect(await within(canvasElement).findByText('soundcloud.com/kestrel-berlin')).toBeVisible();
	};

	const knownLink = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await typeInto(canvasElement, 'Links (optional)', 'https://soundcloud.com/kestrel-berlin');
		within(canvasElement).getByLabelText('Links (optional)').blur();
		await expect(await within(canvasElement).findByRole('button', { name: 'Use Kestrel' })).toBeVisible();
	};

	const refused = async ({ canvasElement }: { canvasElement: HTMLElement }) => {
		await typeInto(canvasElement, 'Name', 'Taken');
		within(canvasElement).getByRole('button', { name: 'Add to lineup' }).click();
		await expect(await within(canvasElement).findByText(REFUSAL)).toBeVisible();
	};
</script>

<Story name="Empty" globals={desktop} tags={['desktop-only']} />

<Story name="Empty, light" globals={desktop} tags={['desktop-only']} beforeEach={light} />

<Story name="Suggestions by name" globals={desktop} tags={['desktop-only']} play={suggestions} />

<Story name="Suggestions by name, light" globals={desktop} tags={['desktop-only']} beforeEach={light} play={suggestions} />

<Story name="A link names a DJ, phone" globals={phone} play={knownLink} />

<Story name="A link names a DJ, phone, light" globals={phone} beforeEach={light} play={knownLink} />

<Story name="Adding refused, phone" globals={phone} play={refused} />

<Story name="Adding refused, phone, light" globals={phone} beforeEach={light} play={refused} />
