import { expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import SocialMeta from './SocialMeta.svelte';

const tag = (selector: string) => document.head.querySelector(selector)?.getAttribute('content');

const href = (selector: string) => document.head.querySelector(selector)?.getAttribute('href');

it('writes the title, the canonical address and what link previews show', async () => {
	await render(SocialMeta, {
		meta: {
			title: 'Neon Tide',
			description: 'Rolling techno',
			url: 'https://localnetwork.test/@neon.test',
			type: 'profile',
			image: {
				url: 'https://localnetwork.test/og/site.png',
				alt: 'Neon Tide, a solo DJ from Berlin',
				width: 1200,
				height: 630
			}
		}
	});

	await expect.poll(() => document.title).toBe('Neon Tide · Local Network');
	expect(tag('meta[name="description"]')).toBe('Rolling techno');
	expect(href('link[rel="canonical"]')).toBe('https://localnetwork.test/@neon.test');
	expect(tag('meta[property="og:url"]')).toBe('https://localnetwork.test/@neon.test');
	expect(tag('meta[property="og:title"]')).toBe('Neon Tide');
	expect(tag('meta[property="og:site_name"]')).toBe('Local Network');
	expect(tag('meta[property="og:type"]')).toBe('profile');
	expect(tag('meta[property="og:image"]')).toBe('https://localnetwork.test/og/site.png');
	expect(tag('meta[property="og:image:width"]')).toBe('1200');
	expect(tag('meta[property="og:image:height"]')).toBe('630');
	expect(tag('meta[property="og:image:alt"]')).toBe('Neon Tide, a solo DJ from Berlin');
	expect(tag('meta[name="twitter:image:alt"]')).toBe('Neon Tide, a solo DJ from Berlin');
	// The card is wide, so X shows it large.
	expect(tag('meta[name="twitter:card"]')).toBe('summary_large_image');
	expect(document.head.querySelector('meta[name="robots"]')).toBeNull();
	expect(document.head.querySelector('meta[property^="og:video"]')).toBeNull();
});

it('names a clip that previews play over the card, at its size, keeping the large card on X', async () => {
	await render(SocialMeta, {
		meta: {
			title: 'locallibrary',
			description: 'Keeps your drives in sync',
			url: 'https://localnetwork.test/tools/locallibrary',
			type: 'video.other',
			image: { url: 'https://localnetwork.test/og/site.png', alt: 'Local Network', width: 1200, height: 630 },
			video: { url: 'https://localnetwork.test/clip.mp4', width: 1200, height: 630 }
		}
	});

	await expect.poll(() => tag('meta[property="og:video"]')).toBe('https://localnetwork.test/clip.mp4');
	expect(tag('meta[property="og:video:secure_url"]')).toBe('https://localnetwork.test/clip.mp4');
	expect(tag('meta[property="og:video:type"]')).toBe('video/mp4');
	expect(tag('meta[property="og:video:width"]')).toBe('1200');
	expect(tag('meta[property="og:video:height"]')).toBe('630');
	expect(tag('meta[property="og:type"]')).toBe('video.other');
	expect(tag('meta[property="og:image"]')).toBe('https://localnetwork.test/og/site.png');
	expect(tag('meta[name="twitter:card"]')).toBe('summary_large_image');
});

it('takes its own document title, and keeps a page out of search when asked, without a picture', async () => {
	await render(SocialMeta, {
		meta: {
			title: 'Local Network',
			documentTitle: 'Local Network · Find local DJs for your show',
			description: 'Promoters find local DJs.',
			url: 'https://localnetwork.test/',
			type: 'website',
			noindex: true
		}
	});

	await expect.poll(() => document.title).toBe('Local Network · Find local DJs for your show');
	expect(tag('meta[name="robots"]')).toBe('noindex');
	expect(document.head.querySelector('meta[property="og:image"]')).toBeNull();
	expect(tag('meta[name="twitter:card"]')).toBe('summary');
});

it('gives a picture of unknown size (a profile avatar) no size, on the small card', async () => {
	await render(SocialMeta, {
		meta: {
			title: 'Neon',
			description: 'Rolling techno',
			url: 'https://localnetwork.test/@neon.test',
			type: 'profile',
			image: { url: 'https://localnetwork.test/media/did:plc:neon/b', alt: "Neon's picture" }
		}
	});

	await expect.poll(() => tag('meta[property="og:image"]')).toBe('https://localnetwork.test/media/did:plc:neon/b');
	expect(document.head.querySelector('meta[property="og:image:width"]')).toBeNull();
	expect(tag('meta[name="twitter:card"]')).toBe('summary');
});
