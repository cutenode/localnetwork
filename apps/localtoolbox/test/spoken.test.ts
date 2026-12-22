// What a screen reader says moving through the popup, from the web app's shared helper
// (apps/web/src/lib/testing/spoken.ts). The audits in a11y.test.ts check each control has a name;
// these check the order they're heard in, and where focus goes when a sheet opens and closes.
import { describe, it, expect } from 'vitest';
import { listen, readThrough } from '../../../apps/web/src/lib/testing/spoken.ts';
import { mountApp, panelChrome, settle, settingsSheet } from './helpers/panel.ts';

describe('the popup read by a screen reader', () => {
	it('reads the header, the hint for a page it cannot use, and the four tools in order', async () => {
		panelChrome({ tab: { id: 1, url: 'https://example.com/' } });
		await mountApp();

		expect(await readThrough(document.body)).toEqual([
			'document',
			'main',
			'heading, localtoolbox, level 1',
			'button, open the session queue: empty, not expanded',
			'button, open settings, not expanded',
			'button, theme: follows the browser. switch to light',
			'paragraph',
			'open a SoundCloud playlist, likes or track page in this tab.',
			'end of paragraph',
			'navigation, tools',
			'button, Playlist to text a playlist, likes or track page as text you can paste.',
			'Playlist to text',
			'a playlist, likes or track page as text you can paste.',
			'end of button, Playlist to text a playlist, likes or track page as text you can paste.',
			'button, Manager list tracks from playlist, likes and track pages, and find their download links.',
			'Manager',
			'list tracks from playlist, likes and track pages, and find their download links.',
			'end of button, Manager list tracks from playlist, likes and track pages, and find their download links.',
			'button, Downloader walk the gate links behind a page and save the files.',
			'Downloader',
			'walk the gate links behind a page and save the files.',
			'end of button, Downloader walk the gate links behind a page and save the files.',
			'button, Artists every artist behind your tracks, with their socials.',
			'Artists',
			'every artist behind your tracks, with their socials.',
			'end of button, Artists every artist behind your tracks, with their socials.',
			'end of navigation, tools',
			'end of main',
			'end of document'
		]);
	});

	it('opens settings as a modal dialog from the keyboard, and goes back to its button on Escape', async () => {
		panelChrome({ tab: { id: 1, url: 'https://example.com/' } });
		await mountApp();

		const heard = await listen(document.body, async (reader) => {
			await reader.press('Tab');
			await reader.press('Tab');
			await reader.act();
			await settle();

			for (let item = 0; item < 6; item++) await reader.next();

			await reader.press('Escape');
			await settle();
		});

		expect(settingsSheet()).toBeNull();
		expect(heard).toEqual([
			'button, open the session queue: empty, not expanded',
			'button, open settings, not expanded',
			'dialog, settings, modal',
			'banner',
			'heading, settings, level 2',
			'paragraph, for the whole extension',
			'button, close settings, close',
			'end of banner',
			'heading, SoundCloud pages, level 3',
			'button, open settings, not expanded'
		]);
	});
});
