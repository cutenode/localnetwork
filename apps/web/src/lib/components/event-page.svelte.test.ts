import type { ActionResult } from '$app/forms';
import type { ComponentProps } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { capabilitiesFor } from '#lib/capabilities.ts';
import { type EventPageView, SAVE_MAX_BYTES, SAVE_TOO_LARGE } from '#lib/events.ts';
import { EVENT_STATUS } from '#lib/shows.ts';
import { PAGE_META } from '#lib/testing/page-meta.ts';
import { sharedPost, shareLink } from '#lib/testing/share.ts';
import EventPage from './EventPage.svelte';

// The editor's code, loaded with this file. Edit mode loads it with `import()` once the editor opens, which in a test is
// inside the test's time limit, and a busy run's first cold load of it outlasted that.
await import('./edit/editor.ts');

const tresor = {
	space: 'at:space/did:plc:root/computer.localnetwork.space.venue/3tresor',
	skey: '3tresor',
	name: 'Tresor',
	locality: 'Berlin',
	country: 'DE'
};

const event: EventPageView = {
	name: 'Winter Opening',
	description: 'Doors at eleven.',
	startsAt: '2026-12-05T23:00:00+01:00',
	endsAt: '2026-12-06T06:00:00+01:00',
	tickets: 'https://tickets.example/winter',
	status: EVENT_STATUS.scheduled,
	rkey: '3mwinter',
	audience: 'public',
	venue: tresor,
	timeZone: 'Europe/Berlin',
	confirmed: false,
	neverConfirmed: false,
	lineup: [
		{ name: 'Crew', href: null, value: '/act/3crew/crew', start: '23:00', end: '02:00' },
		{ name: '@dj.test', href: '/@dj.test', value: 'dj.test' }
	],
	media: []
};

const party = { name: 'Night Shift', href: '/party/3lzparty/night-shift' };

/** A few of the time zones the server sends while editing. */
const timeZones = ['UTC', 'Europe/Berlin', 'Europe/London'];

const link = 'https://localnetwork.test/party/3lzparty/3mwinter/winter-opening?t=secret';

/** A public event's metadata, which its page shares. */
const meta = {
	...PAGE_META,
	title: 'Winter Opening',
	url: 'https://localnetwork.test/party/3lzparty/3mwinter/winter-opening'
};

/** One of the party's hosts, signed in, on the event's page, with what a test stands in for the app's navigation. */
const host = {
	subject: {
		kind: 'event' as const,
		uri: 'at:space/did:plc:root/party/did:plc:root/computer.localnetwork.event/3mwinter'
	},
	can: capabilitiesFor('party', 'host'),
	role: 'owner' as const,
	url: new URL('https://localnetwork.test/party/3lzparty/3mwinter/winter-opening'),
	viewer: { did: 'did:plc:host' },
	navigate: async () => {},
	guardNavigation: () => {},
	enhance: () => ({ destroy: () => {} }),
	version: 'bafyreiopened',
	party
};

/**
 * Stands in for SvelteKit's enhance on the page's own forms, answering each send that isn't called off with `result`,
 * and keeping what was sent.
 */
function answering(result: ActionResult) {
	const sent: { action: string; body: FormData }[] = [];

	const enhance: NonNullable<ComponentProps<typeof EventPage>['enhance']> = (form, submit) => {
		const send = async (submitEvent: SubmitEvent) => {
			submitEvent.preventDefault();
			const action = new URL(form.action);
			const body = new FormData(form, submitEvent.submitter);
			let cancelled = false;

			const callback = await submit?.({
				action,
				formData: body,
				formElement: form,
				submitter: submitEvent.submitter,
				cancel: () => (cancelled = true),
				controller: new AbortController()
			});

			if (cancelled) return;
			sent.push({ action: form.action, body });
			// SAFETY: the answers are what the page's `?/cancel` and `?/resetLink` give (changeEvent): nothing, or a refusal.
			await callback?.({ action, formData: body, formElement: form, update: async () => {}, result: result as never });
		};

		const listener = (submitEvent: SubmitEvent) => void send(submitEvent);
		form.addEventListener('submit', listener);

		return { destroy: () => form.removeEventListener('submit', listener) };
	};

	return { sent, enhance };
}

const bar = () => page.getByRole('region', { name: 'Edit this page' });

const name = () => page.getByRole('textbox', { name: 'Name (required)' });

/** The editor loads after the page draws, and puts focus on the name once its form is listening for changes. */
async function editorReady() {
	await expect.element(name()).toHaveFocus();
}

beforeEach(() => localStorage.clear());

afterEach(() => vi.restoreAllMocks());

describe('EventPage', () => {
	it('shows a visitor its night, venue, party, standing, tickets, lineup and what it is about', async () => {
		await render(EventPage, { event, party, status: 'listed', version: 'bafyreiopened' });

		await expect.element(page.getByRole('heading', { level: 1, name: 'Winter Opening' })).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: 'Night Shift' })).toHaveAttribute('href', party.href);
		await expect.element(page.getByText('Sat 5 Dec')).toHaveAttribute('datetime', event.startsAt);
		// Its generated cover, which the date and name are set on.
		expect(document.querySelector('canvas[data-cover]')).not.toBeNull();
		await expect.element(page.getByText('23:00 to 06:00')).toBeInTheDocument();
		await expect.element(page.getByText('Berlin', { exact: true })).toBeInTheDocument();
		// The town and its hours read as one line, spaced, the way a show card has them.
		expect(page.getByText('Berlin', { exact: true }).element().parentElement?.textContent?.trim()).toBe(
			'Berlin, 23:00 to 06:00'
		);
		await expect.element(page.getByRole('link', { name: 'Tresor' })).toHaveAttribute('href', '/venue/3tresor/tresor');
		await expect.element(page.getByText('Waiting for the venue')).toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: 'Tickets' }))
			.toHaveAttribute('href', 'https://tickets.example/winter');
		await expect.element(page.getByText('Doors at eleven.')).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: '@dj.test' })).toHaveAttribute('href', '/@dj.test');
		await expect
			.element(page.getByRole('listitem').filter({ hasText: 'Crew' }))
			.toMatchTextContent(/Crew\s*23:00 to 02:00/);
		expect(page.getByRole('link', { name: 'Crew' }).elements()).toHaveLength(0);
		expect(bar().elements()).toHaveLength(0);
		expect(page.getByText('Private link').elements()).toHaveLength(0);
	});

	it('says Confirmed once the venue has, and marks a new date', async () => {
		await render(EventPage, {
			event: { ...event, confirmed: true, status: EVENT_STATUS.rescheduled, lineup: [], description: undefined },
			party,
			status: 'listed',
			version: 'bafyreiopened'
		});

		await expect.element(page.getByText('Confirmed')).toBeInTheDocument();
		await expect.element(page.getByText('New date')).toBeInTheDocument();
		expect(page.getByText('Waiting for the venue').elements()).toHaveLength(0);
		expect(page.getByRole('heading', { level: 2 }).elements()).toHaveLength(0);
	});

	it('tells its people an event whose night ended while it waited for the venue was never confirmed', async () => {
		await render(EventPage, { ...host, event: { ...event, neverConfirmed: true }, status: 'listed' });

		await expect.element(page.getByText('Never confirmed')).toBeInTheDocument();
		expect(page.getByText('Waiting for the venue').elements()).toHaveLength(0);
	});

	it('marks a cancelled event, with no tickets, standing or way to cancel it again', async () => {
		await render(EventPage, { ...host, event: { ...event, status: EVENT_STATUS.cancelled }, status: 'listed' });

		await expect.element(page.getByText('Cancelled')).toBeInTheDocument();
		expect(page.getByRole('link', { name: 'Tickets' }).elements()).toHaveLength(0);
		expect(page.getByText('Waiting for the venue').elements()).toHaveLength(0);
		expect(page.getByRole('button', { name: 'Cancel event' }).elements()).toHaveLength(0);
	});

	it('cancels a published event once its host confirms, over the version the page shows', async () => {
		const server = answering({ type: 'success', status: 200, location: host.url.pathname });
		const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
		await render(EventPage, { ...host, enhance: server.enhance, event, status: 'listed' });

		await page.getByRole('button', { name: 'Cancel event' }).click();
		expect(confirm).toHaveBeenCalledWith('Cancel Winter Opening? It stays listed, marked Cancelled.');
		expect(server.sent).toEqual([]);

		await page.getByRole('button', { name: 'Cancel event' }).click();
		await expect.poll(() => server.sent.map(({ body }) => body.get('cid'))).toEqual(['bafyreiopened']);
		expect(server.sent[0].action).toMatch(/\?\/cancel$/);
		expect(page.getByRole('alert').elements()).toHaveLength(0);
	});

	it("gives a private event's people its link to copy, and resets it once they confirm", async () => {
		const copy = vi
			.spyOn(navigator.clipboard, 'writeText')
			.mockResolvedValueOnce()
			.mockRejectedValueOnce(new Error('denied'));

		vi.spyOn(window, 'confirm').mockReturnValue(true);

		const server = answering({
			type: 'failure',
			status: 403,
			location: host.url.pathname,
			data: { error: "You don't have permission to do that" }
		});

		await render(EventPage, {
			...host,
			enhance: server.enhance,
			event: { ...event, audience: 'private' },
			status: 'private',
			link
		});

		await expect.element(page.getByRole('textbox', { name: 'Private link' })).toHaveValue(link);
		await expect.element(page.getByText('Private', { exact: true })).toBeInTheDocument();
		await page.getByRole('button', { name: 'Copy link' }).click();
		expect(copy).toHaveBeenCalledWith(link);
		await expect.element(page.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Copy link' }), { timeout: 3000 }).toBeInTheDocument();
		// Copying can be refused, and then it just doesn't say Copied.
		await page.getByRole('button', { name: 'Copy link' }).click();
		expect(copy).toHaveBeenCalledTimes(2);
		expect(page.getByRole('button', { name: 'Copied' }).elements()).toHaveLength(0);

		await page.getByRole('button', { name: 'Reset link' }).click();
		await expect.element(page.getByRole('alert')).toHaveTextContent("You don't have permission to do that");
		expect(server.sent[0].action).toMatch(/\?\/resetLink$/);
	});

	it('hides what only its people see while viewing as a visitor', async () => {
		await render(EventPage, { ...host, event: { ...event, audience: 'private' }, status: 'private', link });

		await page.getByRole('button', { name: 'View as visitor' }).click();
		expect(page.getByText('Private link').elements()).toHaveLength(0);
		expect(page.getByText('Private', { exact: true }).elements()).toHaveLength(0);
		expect(page.getByRole('button', { name: 'Cancel event' }).elements()).toHaveLength(0);
	});

	it('turns each part into its field in edit mode, the venue before its times', async () => {
		await render(EventPage, { ...host, event, status: 'listed', editing: true });

		await expect.element(name()).toHaveValue('Winter Opening');
		await expect.element(page.getByRole('textbox', { name: 'About' })).toHaveValue('Doors at eleven.');
		await expect.element(page.getByText('Tresor')).toBeInTheDocument();
		await expect.element(page.getByLabelText('Date')).toHaveValue('2026-12-05');
		await expect.element(page.getByLabelText('Starts')).toHaveValue('23:00');
		await expect.element(page.getByLabelText('Ends')).toHaveValue('06:00');
		expect(page.getByLabelText('Time zone').elements()).toHaveLength(0);

		const values = (field: string) =>
			[...document.querySelectorAll<HTMLInputElement>(`input[name=${field}]`)].map((input) => input.value);

		expect(values('performer')).toEqual(['/act/3crew/crew', 'dj.test']);
		expect(values('setStart')).toEqual(['23:00', '']);
		await expect
			.element(page.getByRole('textbox', { name: 'Ticket link' }))
			.toHaveValue('https://tickets.example/winter');
		await expect.element(page.getByRole('radio', { name: /^Public/ })).toBeChecked();

		const order = [...document.querySelectorAll('h2')].map((heading) => heading.textContent);
		expect(order.indexOf('Where')).toBeLessThan(order.indexOf('When'));
	});

	it('draws its link preview, cover and all, in the colors picked for it', async () => {
		const own = { background: '#14213d', accent: '#fca311' };
		await render(EventPage, { ...host, event: { ...event, cardColors: own }, status: 'listed', editing: true });

		await expect.element(page.getByLabelText('Card colors')).toHaveValue('own');
		await expect.element(page.getByLabelText('Background')).toHaveValue(own.background);
		const cover = () => document.querySelector<HTMLImageElement>('img[src^="data:image/png"]')?.src;
		await expect.poll(cover).toBeTruthy();
		const owned = cover();

		await page.getByLabelText('Card colors').selectOptions('From its name');
		await expect.poll(cover).not.toBe(owned);
	});

	it('puts the times on a time zone of their own once there is no venue, and counts that as a change', async () => {
		await render(EventPage, { ...host, timeZones, event, status: 'listed', editing: true });
		await editorReady();
		expect(page.getByLabelText('Time zone').elements()).toHaveLength(0);

		await page.getByRole('button', { name: 'Change venue' }).click();

		// It starts on the clock the times were on, the venue's, so nothing about them moves.
		await expect.element(page.getByRole('combobox', { name: 'Time zone' })).toHaveValue('Europe/Berlin');
		await expect.element(page.getByLabelText('Date')).toBeEnabled();
		await expect.element(bar()).toMatchTextContent(/Unsaved changes/);
	});

	it('asks how the times move to another clock, and saves again with the answer', async () => {
		const server = answering({ type: 'success', status: 200, location: host.url.pathname });

		const form = {
			error: 'Pick which times to keep',
			reauth: false,
			values: { name: 'Winter Opening', publish: 'on' },
			field: { name: 'zoneChange', row: 0 },
			choice: {
				name: 'zoneChange',
				question:
					'The venue is in Europe/Berlin. Keep 22:00 on its clock (22:00 Berlin), or keep the same moment (23:00 Berlin)?',
				options: [
					{ value: 'clock', label: 'Keep 22:00 on its clock' },
					{ value: 'instant', label: 'Keep the same moment' }
				]
			}
		};

		await render(EventPage, { ...host, enhance: server.enhance, event, status: 'draft', editing: true, form });
		await editorReady();

		await expect
			.element(page.getByText(/^The venue is in Europe\/Berlin\. Keep 22:00 on its clock/))
			.toBeInTheDocument();
		await page.getByRole('button', { name: 'Keep the same moment' }).click();

		await expect.poll(() => server.sent.map(({ body }) => body.get('zoneChange'))).toEqual(['instant']);
		// It was a publish that was asked, so answering publishes.
		expect(server.sent[0].body.get('publish')).toBe('on');
	});

	it('says why a save refused someone on the lineup, under it', async () => {
		const form = {
			error: "There's no account called nobody.test",
			reauth: false,
			field: { name: 'performer', row: 1 }
		};

		await render(EventPage, { ...host, event, status: 'listed', editing: true, form });

		await expect.element(page.getByText("There's no account called nobody.test", { exact: true }).last()).toBeVisible();
		await expect
			.element(page.getByRole('combobox', { name: 'Performer' }).first())
			.toHaveAccessibleDescription("There's no account called nobody.test");
	});

	it('counts a lineup row taken off as a change', async () => {
		await render(EventPage, { ...host, event, status: 'listed', editing: true });
		await editorReady();

		await page.getByRole('button', { name: 'Remove from lineup' }).first().click();

		expect(page.getByRole('combobox', { name: 'Performer' }).elements()).toHaveLength(1);
		await expect.element(bar()).toMatchTextContent(/Unsaved changes/);
		await page.getByRole('button', { name: 'Add to lineup' }).click();
		expect(page.getByRole('combobox', { name: 'Performer' }).elements()).toHaveLength(2);
	});

	describe('images', () => {
		// A 1x1 PNG, so each image draws without a server.
		const src =
			'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

		const pictured: EventPageView = {
			...event,
			media: [
				{
					cid: 'bafyflyer',
					src,
					role: 'flyer',
					alt: 'The flyer: Winter Opening in white on black',
					width: 1080,
					height: 1350
				},
				{ cid: 'bafythumb', src, role: 'thumbnail', alt: '' }
			]
		};

		it('shows each whole at its own shape, with its alt text, and a decorative one to no screen reader', async () => {
			await render(EventPage, { event: pictured, party, status: 'listed', version: 'bafyreiopened' });

			const flyer = page.getByRole('img', { name: 'The flyer: Winter Opening in white on black' });
			await expect.element(flyer).toHaveAttribute('width', '1080');
			await expect.element(flyer).toHaveAttribute('height', '1350');
			expect(page.getByRole('heading', { name: 'Images' }).elements()).toHaveLength(1);
			// Both draw, and only the flyer is named.
			expect(document.querySelectorAll('li > img')).toHaveLength(2);
			expect(page.getByRole('listitem').getByRole('img').elements()).toHaveLength(1);
		});

		it('edits them as rows: role, alt text or decorative, added and removed as a change', async () => {
			await render(EventPage, { ...host, event: pictured, status: 'listed', editing: true });
			await editorReady();

			const alts = page.getByRole('textbox', { name: 'Alt text' });
			await expect.element(alts.first()).toHaveValue('The flyer: Winter Opening in white on black');
			await expect.element(page.getByRole('combobox', { name: 'Shown as' }).last()).toHaveValue('thumbnail');
			await expect.element(page.getByRole('checkbox', { name: 'Decorative, no alt text' }).last()).toBeChecked();
			await expect.element(alts.last()).toHaveAttribute('readonly');

			await page.getByRole('button', { name: 'Remove image' }).last().click();
			expect(alts.elements()).toHaveLength(1);
			await expect.element(bar()).toMatchTextContent(/Unsaved changes/);

			const file = new File([Uint8Array.from(atob(src.split(',')[1]), (char) => char.charCodeAt(0))], 'flyer.png', {
				type: 'image/png'
			});

			await page.getByRole('button', { name: 'Add image' }).click();
			await userEvent.upload(page.getByLabelText('Image', { exact: true }), file);

			// The new one shows before it's saved.
			expect(document.querySelectorAll('img[src^="blob:"]')).toHaveLength(1);
		});

		it('says why a save refused one, under them', async () => {
			const form = {
				error: 'Describe the image, or mark it decorative',
				reauth: false,
				field: { name: 'mediaAlt', row: 0 }
			};

			await render(EventPage, { ...host, event: pictured, status: 'listed', editing: true, form });

			await expect
				.element(page.getByRole('textbox', { name: 'Alt text' }).first())
				.toHaveAccessibleDescription('Describe the image, or mark it decorative');
		});

		describe('over what one save can send', () => {
			/** Picks a file of `bytes` in the last image row, set in place: sending tens of MB to the test driver is slow. */
			const pick = (bytes: number) => {
				const input = page.getByLabelText('Image', { exact: true }).last().element();
				const files = new DataTransfer();
				files.items.add(new File([new Uint8Array(bytes)], 'flyer.png', { type: 'image/png' }));
				// SAFETY: the Image field is a file input.
				(input as HTMLInputElement).files = files.files;
				// A browser sends both as a file is picked: the editor counts changes from `input`.
				input.dispatchEvent(new Event('input', { bubbles: true }));
				input.dispatchEvent(new Event('change', { bubbles: true }));
			};

			const saveButton = () => page.getByRole('button', { name: 'Save' });

			it('holds the save back, saying why, until enough images are taken out', async () => {
				const server = answering({ type: 'success', status: 200, location: host.url.pathname });
				await render(EventPage, { ...host, enhance: server.enhance, event, status: 'listed', editing: true });
				await editorReady();

				pick(SAVE_MAX_BYTES - 1024);
				await page.getByRole('button', { name: 'Add image' }).click();
				pick(2048);

				await expect.element(page.getByRole('alert')).toHaveTextContent(SAVE_TOO_LARGE);
				await expect
					.element(page.getByLabelText('Image', { exact: true }).last())
					.toHaveAccessibleDescription(SAVE_TOO_LARGE);
				await saveButton().click();
				expect(server.sent).toEqual([]);

				await page.getByRole('button', { name: 'Remove image' }).last().click();
				expect(page.getByRole('alert').elements()).toHaveLength(0);
				await saveButton().click();
				await expect.poll(() => server.sent).toHaveLength(1);
			});

			it('says why when the server refused one that got through anyway', async () => {
				const server = answering({
					type: 'failure',
					status: 413,
					location: host.url.pathname,
					data: { error: SAVE_TOO_LARGE, reauth: false }
				});

				await render(EventPage, { ...host, enhance: server.enhance, event, status: 'listed', editing: true });
				await editorReady();
				await userEvent.fill(name(), 'Winter Opening II');
				await saveButton().click();

				await expect.element(bar()).toMatchTextContent(new RegExp(`Couldn't save ${SAVE_TOO_LARGE}`));
			});
		});

		it('starts an event without any on one empty row', async () => {
			await render(EventPage, { ...host, event, status: 'listed', editing: true });

			await expect.element(page.getByLabelText('Image', { exact: true })).toBeInTheDocument();
			expect(page.getByRole('heading', { name: 'Images' }).elements()).toHaveLength(1);
		});
	});

	it('draws an event being made empty, as a draft that needs a name, a venue and a date', async () => {
		await render(EventPage, {
			...host,
			timeZone: 'Europe/London',
			timeZones,
			status: 'draft',
			editing: true,
			version: ''
		});

		await expect.element(page.getByText("This is a draft. Only the party's people can see it.")).toBeInTheDocument();
		await expect.element(name()).toHaveValue('');
		await expect.element(name()).toHaveAttribute('placeholder', 'Event name');
		await expect.element(bar()).toMatchTextContent(/Needs a name, a venue, and a date/);
		await expect.element(page.getByRole('combobox', { name: 'Venue' })).toBeInTheDocument();
		// Until there's a venue its times are on the zone a new draft starts on, which can be changed.
		await expect.element(page.getByRole('combobox', { name: 'Time zone' })).toHaveValue('Europe/London');
		await expect.element(page.getByLabelText('Date')).toBeEnabled();
		expect(page.getByRole('combobox', { name: 'Performer' }).elements()).toHaveLength(1);
		await expect.element(page.getByRole('button', { name: 'Publish' })).toBeInTheDocument();
	});

	it("puts an event with no venue or time zone on UTC, and offers a zone the list doesn't have", async () => {
		const { unmount } = await render(EventPage, {
			...host,
			timeZone: 'Europe/London',
			timeZones,
			event: { ...event, venue: null, timeZone: null },
			status: 'draft',
			editing: true
		});

		await expect.element(page.getByRole('combobox', { name: 'Time zone' })).toHaveValue('UTC');
		await unmount();

		await render(EventPage, {
			...host,
			timeZones,
			event: { ...event, venue: null, timeZone: 'America/New_York' },
			status: 'draft',
			editing: true
		});

		const zone = page.getByRole('combobox', { name: 'Time zone' });
		await expect.element(zone).toHaveValue('America/New_York');
		expect([...zone.element().querySelectorAll('option')].map((option) => option.value)).toEqual([
			'America/New_York',
			...timeZones
		]);
	});

	it("names a venue's country when it has no town", async () => {
		await render(EventPage, {
			...host,
			event: { ...event, venue: { ...tresor, locality: undefined } },
			status: 'listed'
		});

		await expect.element(page.getByText('DE', { exact: true })).toBeInTheDocument();
	});

	it("gives a private draft's people its link, selected whole once it has focus, with no way to cancel it", async () => {
		await render(EventPage, { ...host, event: { ...event, audience: 'private' }, status: 'draft', link });

		const field = page.getByRole('textbox', { name: 'Private link' });
		await expect.element(field).toHaveValue(link);
		expect(page.getByRole('button', { name: 'Cancel event' }).elements()).toHaveLength(0);

		field.element().focus();
		await expect.element(field).toHaveSelection(link);
	});

	it('shows nothing under the buttons when a refusal says no more than that', async () => {
		vi.spyOn(window, 'confirm').mockReturnValue(true);
		const server = answering({ type: 'failure', status: 400, location: host.url.pathname, data: {} });
		await render(EventPage, { ...host, enhance: server.enhance, event, status: 'listed' });

		await page.getByRole('button', { name: 'Cancel event' }).click();
		await expect.poll(() => server.sent).toHaveLength(1);
		expect(page.getByRole('alert').elements()).toHaveLength(0);
	});

	it('gives the night its year once it is in another year', async () => {
		vi.useFakeTimers({ toFake: ['Date'] });
		vi.setSystemTime(new Date('2027-03-01T12:00:00Z'));

		try {
			await render(EventPage, { event, party, status: 'listed', version: 'bafyreiopened' });
			await expect.element(page.getByText('Sat 5 Dec 2026')).toBeInTheDocument();
		} finally {
			vi.useRealTimers();
		}
	});

	it('names the time zone of an event with no venue yet', async () => {
		await render(EventPage, {
			...host,
			event: { ...event, venue: null, timeZone: 'America/New_York' },
			status: 'draft'
		});

		await expect.element(page.getByText('America/New_York')).toBeInTheDocument();
		expect(page.getByText('Waiting for the venue').elements()).toHaveLength(0);
	});

	it('shows a draft without its standing, and its notice only to its people', async () => {
		await render(EventPage, { ...host, event: { ...event, startsAt: undefined, endsAt: undefined }, status: 'draft' });

		await expect.element(page.getByText("This is a draft. Only the party's people can see it.")).toBeInTheDocument();
		expect(page.getByText('Waiting for the venue').elements()).toHaveLength(0);
		expect(page.getByText('23:00 to 06:00').elements()).toHaveLength(0);
		expect(page.getByRole('button', { name: 'Cancel event' }).elements()).toHaveLength(0);
		await page.getByRole('button', { name: 'View as visitor' }).click();
		expect(page.getByText("This is a draft. Only the party's people can see it.").elements()).toHaveLength(0);
	});

	it('shares a public event on Bluesky beside its tickets, and never a private one', async () => {
		const screen = await render(EventPage, { event, party, status: 'listed', version: 'bafyreiopened', meta });

		await expect.element(shareLink()).toBeVisible();
		expect(sharedPost()).toBe(`Winter Opening\n${meta.url}`);
		await screen.unmount();
		// Its people see the private event with its link, which the page's metadata never carries, and still no way to share.
		await render(EventPage, {
			...host,
			event: { ...event, audience: 'private' },
			link,
			status: 'private',
			meta: { ...meta, noindex: true }
		});

		await expect.element(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
		expect(shareLink().elements()).toHaveLength(0);
	});

	it('takes typing in the name once the editor is ready', async () => {
		await render(EventPage, { ...host, event, status: 'listed', editing: true });
		await editorReady();

		await userEvent.keyboard(' Late');

		await expect.element(name()).toHaveValue('Winter Opening Late');
		await expect.element(bar()).toMatchTextContent(/Unsaved changes/);
	});
});

describe('Going and Interested', () => {
	/** Someone signed in who isn't one of the party's people. */
	const guest = { ...host, can: [], role: undefined, viewer: { did: 'did:plc:fan' } };

	const rsvp = { going: 12, interested: 1, answer: 'going' as const };

	const going = () => page.getByRole('button', { name: /^Going/ });

	const interested = () => page.getByRole('button', { name: /^Interested/ });

	it("shows each answer with how many gave it, the viewer's pressed, and sends a change or takes it back", async () => {
		const server = answering({ type: 'success', status: 200, location: host.url.pathname });
		await render(EventPage, { ...guest, enhance: server.enhance, event, rsvp, status: 'listed' });

		await expect.element(going()).toHaveAttribute('aria-pressed', 'true');
		await expect.element(going()).toHaveAccessibleName('Going 12 people');
		await expect.element(interested()).toHaveAttribute('aria-pressed', 'false');
		await expect.element(interested()).toHaveAccessibleName('Interested 1 person');

		await interested().click();
		await going().click();
		await expect.poll(() => server.sent.map(({ body }) => body.get('answer'))).toEqual(['interested', '']);
		expect(server.sent[0].action).toMatch(/\?\/rsvp$/);
		expect(page.getByRole('alert').elements()).toHaveLength(0);
	});

	it('puts Share on Bluesky after them', async () => {
		await render(EventPage, { ...guest, event, rsvp, status: 'listed', meta });

		await expect.element(shareLink()).toBeVisible();
		// In the answers' row, after Tickets.
		expect(shareLink().element().previousElementSibling?.textContent).toBe('Tickets');
		expect(document.getElementById('rsvp')?.contains(shareLink().element())).toBe(true);
		expect(sharedPost()).toBe(`Winter Opening\n${meta.url}`);
	});

	it('shows them without a ticket link when there is none', async () => {
		await render(EventPage, { ...guest, event: { ...event, tickets: undefined }, rsvp, status: 'listed' });

		await expect.element(going()).toBeInTheDocument();
		expect(page.getByRole('link', { name: 'Tickets' }).elements()).toHaveLength(0);
	});

	it('links each to sign-in, back to the event, for someone signed out', async () => {
		await render(EventPage, { ...guest, viewer: null, event, rsvp: { ...rsvp, answer: null }, status: 'listed' });

		const next = encodeURIComponent(`${host.url.pathname}#rsvp`);
		await expect.element(page.getByRole('link', { name: /^Going/ })).toHaveAttribute('href', `/login?next=${next}`);
		await expect
			.element(page.getByRole('link', { name: /^Interested/ }))
			.toHaveAttribute('href', `/login?next=${next}`);
		expect(page.getByRole('button', { name: /^Going/ }).elements()).toHaveLength(0);
	});

	it('asks a session from before the app wrote RSVPs to sign in again, and says why anything else failed', async () => {
		const reauth = answering({
			type: 'failure',
			status: 401,
			location: host.url.pathname,
			data: { error: "Sign in again to say you're going", reauth: true }
		});

		const { unmount } = await render(EventPage, { ...guest, enhance: reauth.enhance, event, rsvp, status: 'listed' });

		await interested().click();
		await expect.element(page.getByText("Sign in again to say you're going.", { exact: false })).toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
		await unmount();

		const down = answering({
			type: 'failure',
			status: 503,
			location: host.url.pathname,
			data: { error: "Going and Interested aren't available right now. Try again in a minute.", reauth: false }
		});

		await render(EventPage, { ...guest, enhance: down.enhance, event, rsvp, status: 'listed' });

		await interested().click();
		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent("Going and Interested aren't available right now. Try again in a minute.");
		expect(page.getByRole('button', { name: 'Sign in again' }).elements()).toHaveLength(0);
	});

	it('shows a refusal sent without scripts beside the answers, not as a failed save', async () => {
		await render(EventPage, {
			...host,
			event,
			rsvp,
			status: 'listed',
			form: { error: "Sign in again to say you're going", reauth: true, values: { answer: 'going' } }
		});

		await expect.element(page.getByRole('button', { name: 'Sign in again' })).toBeInTheDocument();
		await expect.element(bar()).not.toMatchTextContent(/Sign in again/);
	});

	it('leaves them out for an event that takes no answers, and while editing', async () => {
		const { unmount } = await render(EventPage, { ...guest, event, rsvp: null, status: 'listed' });

		await expect.element(page.getByRole('link', { name: 'Tickets' })).toBeInTheDocument();
		expect(going().elements()).toHaveLength(0);
		await unmount();

		await render(EventPage, { ...host, event, rsvp, status: 'listed', editing: true });
		await editorReady();
		expect(going().elements()).toHaveLength(0);
	});
});
