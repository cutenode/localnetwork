import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { type EpkContent, epkFormDefaults } from '#lib/epk.ts';
import { NEON_KIT_PERFORMER, NEON_KITS, neonKit } from '#lib/testing/press-kits.ts';
import { neonPlaying } from '#lib/testing/profiles.ts';
import EpkAsk from './EpkAsk.svelte';
import NewKitScreen from './NewKitScreen.svelte';
import PressKitPage from './PressKitPage.svelte';
import PressKitScreen from './PressKitScreen.svelte';
import { ADDRESS } from '#lib/places.ts';

afterEach(() => {
	vi.restoreAllMocks();
	vi.useRealTimers();
});

const image = (cid: string) => ({ $type: 'blob' as const, ref: { $link: cid }, mimeType: 'image/png', size: 1 });

const granted = { kind: 'granted' as const, since: '2026-10-26T09:00:00Z' };

/** The rest of a press kit with nothing in it but `fields`. */
const content = (fields: Partial<EpkContent> = {}): EpkContent => ({ updatedAt: '2026-10-20T00:00:00Z', ...fields });

describe('PressKitPage', () => {
	const kit = {
		epk: neonKit('3kclubs', 'Clubs'),
		performer: NEON_KIT_PERFORMER,
		base: NEON_KITS.view('3kclubs'),
		back: { href: NEON_KITS.home, label: "Neon Tide's press kits" },
		askHref: '/dashboard/access/3kclubs'
	};

	it('copies its link, says so for a moment, and says nothing when copying is refused', async () => {
		const writeText = vi
			.spyOn(navigator.clipboard, 'writeText')
			.mockResolvedValueOnce()
			.mockRejectedValueOnce(new Error('denied'));

		vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
		await render(PressKitPage, { ...kit, content: null, access: { kind: 'manager' } });

		await userEvent.click(page.getByRole('button', { name: 'Copy link' }));
		await expect.element(page.getByRole('button', { name: 'Copied' })).toBeVisible();
		expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/\/@neon\.test\/press-kits\/3kclubs$/));
		vi.advanceTimersByTime(2000);
		await expect.element(page.getByRole('button', { name: 'Copy link' })).toBeVisible();

		await userEvent.click(page.getByRole('button', { name: 'Copy link' }));
		await expect.poll(() => writeText.mock.calls.length).toBe(2);
		await expect.element(page.getByRole('button', { name: 'Copy link' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Copied' }).elements()).toHaveLength(0);
	});

	it("opens the browser's print dialog to print it or save it as a PDF", async () => {
		const print = vi.spyOn(window, 'print').mockImplementation(() => {});
		await render(PressKitPage, { ...kit, content: null, access: { kind: 'manager' } });

		await userEvent.click(page.getByRole('button', { name: 'Print or save as PDF' }));

		expect(print).toHaveBeenCalledOnce();
	});

	it("says what kind of performer it is when nothing else has a bio, and leaves out what the performer hasn't filled in", async () => {
		const bare = { name: 'Neon Tide', kind: 'DJ', avatarUrl: null };

		const screen = await render(PressKitPage, {
			...kit,
			epk: neonKit('3kclubs', 'Clubs', { headline: undefined, updatedAt: undefined }),
			performer: bare,
			content: null,
			access: { kind: 'canAsk', rule: 'review' }
		});

		const bio = page.getByRole('region', { name: 'Bio' });

		await expect.element(page.getByText('Press kit · Clubs · Updated Oct 1, 2026')).toBeVisible();
		await expect.element(bio.getByText('DJ.', { exact: true })).toBeVisible();
		await expect.element(page.getByRole('heading', { name: 'Highlights' })).not.toBeInTheDocument();
		await expect.element(page.getByText(/techno/)).not.toBeInTheDocument();
		await expect.element(page.getByRole('heading', { name: /^Sound|^Recent sets/ })).not.toBeInTheDocument();

		await screen.rerender({ performer: { ...bare, location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' } } });
		await expect.element(bio.getByText('DJ from Berlin, DE.', { exact: true })).toBeVisible();

		// The tagline stands in for both the headline and the bio.
		await screen.rerender({ performer: { ...bare, tagline: 'Rolling, hypnotic techno' } });
		await expect.element(page.getByText('Rolling, hypnotic techno', { exact: true })).toHaveLength(2);
	});

	it("shows its photos and the ones it keeps for people let in, from the press kit's own page", async () => {
		await render(PressKitPage, {
			...kit,
			epk: neonKit('3kclubs', 'Clubs', { photos: [{ image: image('bafyone'), alt: 'Neon Tide at Halle Nord' }] }),
			content: content({ photos: [{ image: image('bafytwo'), alt: 'Neon Tide behind the decks' }] }),
			access: granted
		});

		await expect.element(page.getByRole('heading', { name: 'Photos' })).toBeVisible();
		await expect
			.element(page.getByRole('img', { name: 'Neon Tide at Halle Nord' }))
			.toHaveAttribute('src', '/@neon.test/press-kits/3kclubs/photos/bafyone');
		await expect
			.element(page.getByRole('img', { name: 'Neon Tide behind the decks' }))
			.toHaveAttribute('src', '/@neon.test/press-kits/3kclubs/photos/bafytwo');
		await expect.element(page.getByLabelText('On request')).toBeInTheDocument();
	});

	it("shows each account's sound and sets, saying whose once there are several", async () => {
		const neon = neonPlaying({ stats: true });
		const screen = await render(PressKitPage, { ...kit, content: null, access: { kind: 'manager' }, dj: neon });

		await expect.element(page.getByRole('heading', { name: 'Sound', exact: true })).toBeVisible();
		await expect.element(page.getByRole('heading', { name: 'Recent sets', exact: true })).toBeVisible();

		await screen.rerender({
			dj: [...neon, { did: 'did:plc:remy', handle: 'remy.test', profile: null, sets: [], picks: null, playlists: [] }]
		});
		await expect.element(page.getByRole('heading', { name: 'Sound · @neon.test' })).toBeVisible();
		await expect.element(page.getByRole('heading', { name: 'Recent sets · @neon.test' })).toBeVisible();
		await expect.element(page.getByRole('heading', { name: /@remy\.test/ })).not.toBeInTheDocument();
	});

	it('books through the details the press kit gives, or offers an inquiry when it gives none', async () => {
		const screen = await render(PressKitPage, {
			...kit,
			content: content({ techRider: '2x CDJ-3000, DJM-V10' }),
			access: granted,
			inquiryHref: '/@neon.test?inquire'
		});

		const booking = page.getByRole('region', { name: 'Booking' });

		await expect.element(booking.getByText('2x CDJ-3000, DJM-V10')).toBeVisible();
		await expect.element(booking.getByText('Email')).not.toBeInTheDocument();
		await expect.element(page.getByRole('heading', { name: 'Press', exact: true })).not.toBeInTheDocument();

		await screen.rerender({ content: content({ contact: { email: 'bookings@neon-tide.test' } }) });
		await expect
			.element(booking.getByRole('link', { name: 'bookings@neon-tide.test' }))
			.toHaveAttribute('href', 'mailto:bookings@neon-tide.test');
		await expect.element(booking.getByText('Tech rider')).not.toBeInTheDocument();

		await screen.rerender({ content: content() });
		await expect.element(booking.getByText(/No contact details in this press kit\./)).toBeVisible();
		await expect
			.element(booking.getByRole('link', { name: 'Send an inquiry' }))
			.toHaveAttribute('href', '/@neon.test?inquire');

		await screen.rerender({ inquiryHref: null });
		await expect.element(booking.getByRole('link')).not.toBeInTheDocument();
	});
});

describe('PressKitScreen', () => {
	const screen = { name: 'Neon Tide', href: '/@neon.test', mixesHref: '/@me?edit', viewerDid: 'did:plc:neon' };

	const editor = {
		epk: null,
		title: 'Untitled press kit',
		draft: null,
		others: [],
		values: epkFormDefaults,
		waiting: 0,
		notice: null
	};

	it("opens an unpublished press kit's editor with nothing to view yet, and a published one's with no one waiting", async () => {
		const { rerender } = await render(PressKitScreen, { ...screen, editor, view: null });

		await expect.element(page.getByRole('heading', { name: 'Untitled press kit' })).toBeVisible();
		await expect.element(page.getByRole('link', { name: 'View', exact: true })).not.toBeInTheDocument();
		await expect.element(page.getByRole('status')).not.toBeInTheDocument();

		await rerender({ editor: { ...editor, epk: neonKit('3kclubs', 'Clubs'), title: 'Clubs' } });
		await expect
			.element(page.getByRole('link', { name: 'Access', exact: true }))
			.toHaveAttribute('href', '/dashboard/press-kits/3kclubs/access');
	});

	it("shows the editor's photos from the press kit's own page", async () => {
		const photo = { cid: 'bafyone', alt: 'Neon Tide at Halle Nord', credit: '', visibility: 'public' as const };
		await render(PressKitScreen, {
			...screen,
			editor: { ...editor, values: { ...epkFormDefaults, photos: [photo] } },
			view: null
		});

		const shown = page.getByRole('img', { name: 'Neon Tide at Halle Nord' });
		await expect
			.element(shown)
			.toHaveAttribute('src', expect.stringMatching(/^\/@neon\.test\/press-kits\/.*\/photos\/bafyone$/));
	});

	it('keeps what was entered after a save that failed, saying why in place of the notice', async () => {
		await render(PressKitScreen, {
			...screen,
			editor: { ...editor, notice: 'Draft saved.' },
			view: null,
			form: { error: 'Give it a name', values: { ...epkFormDefaults, headline: 'Late rooms' } }
		});

		await expect.element(page.getByRole('alert')).toHaveTextContent('Give it a name');
		await expect.element(page.getByRole('textbox', { name: 'Headline' })).toHaveValue('Late rooms');
		await expect.element(page.getByText('Draft saved.')).not.toBeInTheDocument();
	});

	it('offers to sign in again above the editor when the session can no longer save', async () => {
		await render(PressKitScreen, {
			...screen,
			editor,
			view: null,
			form: { error: 'Sign in again to save press kits', reauth: true }
		});

		await expect
			.element(page.getByRole('alert'))
			.toHaveTextContent('Sign in again to save press kits. It takes a moment and brings you back here.');
		const signIn = page.getByRole('button', { name: 'Sign in again' }).element().closest('form')!;
		expect(new FormData(signIn).get('handle')).toBe('did:plc:neon');
	});

	it('shows the published press kit to someone let in, with its inquiry link and none of the managing buttons', async () => {
		await render(PressKitScreen, {
			...screen,
			editor: null,
			view: {
				epk: neonKit('3kclubs', 'Clubs', { photos: [{ image: image('bafyone'), alt: 'Neon Tide at Halle Nord' }] }),
				access: granted,
				content: content(),
				performer: NEON_KIT_PERFORMER,
				dj: [],
				inquiryHref: '/@neon.test?inquire'
			}
		});

		await expect
			.element(page.getByRole('img', { name: 'Neon Tide at Halle Nord' }))
			.toHaveAttribute('src', '/@neon.test/press-kits/3kclubs/photos/bafyone');
		await expect
			.element(page.getByRole('link', { name: 'Send an inquiry' }))
			.toHaveAttribute('href', '/@neon.test?inquire');
		await expect.element(page.getByRole('link', { name: 'Edit', exact: true })).not.toBeInTheDocument();
	});

	it('offers its own people no inquiry, though the page has one for others', async () => {
		await render(PressKitScreen, {
			...screen,
			editor: null,
			view: {
				epk: neonKit('3kclubs', 'Clubs', { photos: [{ image: image('bafyone'), alt: 'Neon Tide at Halle Nord' }] }),
				access: { kind: 'manager' },
				content: content(),
				performer: NEON_KIT_PERFORMER,
				dj: [],
				inquiryHref: '/@neon.test?inquire'
			}
		});

		// The photo is lazy and its address answers nothing here, so it's in the page without ever showing.
		await expect.element(page.getByRole('img', { name: 'Neon Tide at Halle Nord' })).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: 'Send an inquiry' })).not.toBeInTheDocument();
	});

	it('sends someone who can ask for a press kit to ask for that one', async () => {
		await render(PressKitScreen, {
			...screen,
			editor: null,
			view: {
				epk: neonKit('3kclubs', 'Clubs'),
				access: { kind: 'canAsk', rule: 'review' },
				content: null,
				performer: NEON_KIT_PERFORMER,
				dj: [],
				inquiryHref: null
			}
		});

		await expect
			.element(page.getByRole('link', { name: 'Ask for access' }))
			.toHaveAttribute('href', '/dashboard/access/3kclubs');
	});
});

describe('NewKitScreen', () => {
	const screen = {
		name: 'Neon Tide',
		href: '/@neon.test',
		mixesHref: '/@me?edit',
		values: epkFormDefaults
	};

	it("offers to sign in again when the session can't, keeping what was typed", async () => {
		await render(NewKitScreen, {
			...screen,
			viewerDid: 'did:plc:neon',
			form: { error: 'Sign in again to save press kits', reauth: true, values: { ...epkFormDefaults, title: 'Clubs' } }
		});

		await expect
			.element(page.getByText('Make one for each kind of booking. Save a draft, or publish it now.', { exact: true }))
			.toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Sign in again' })).toBeVisible();
		await expect.element(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Clubs');
	});
});

describe('EpkAsk', () => {
	it('sends someone already let in back to a press kit with no headline', async () => {
		await render(EpkAsk, {
			epk: neonKit('3kclubs', 'Clubs', { headline: undefined }),
			performer: { name: 'Neon Tide', avatarUrl: null },
			access: granted,
			kitHref: '/@neon.test/press-kits/3kclubs'
		});

		await expect.element(page.getByRole('heading', { name: 'Clubs', exact: true })).toBeVisible();
		await expect.element(page.getByText(/hypnotic techno/)).not.toBeInTheDocument();
		await expect
			.element(page.getByRole('link', { name: 'Open the press kit' }))
			.toHaveAttribute('href', '/@neon.test/press-kits/3kclubs');
	});
});
