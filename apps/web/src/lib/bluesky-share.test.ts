import { describe, expect, it } from 'vitest';
import { composeIntentUrl, isShareable, shareText } from './bluesky-share.page-only.ts';
import { PAGE_META } from './testing/page-meta.ts';

const url = 'https://localnetwork.test/party/3lzparty/3mwinter/winter-opening';

/** Graphemes in `text`, as Bluesky counts a post. */
const length = (text: string) => [...new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text)].length;

describe('isShareable', () => {
	it('shares a public page, and not one kept out of search or without metadata', () => {
		expect(isShareable(PAGE_META)).toBe(true);
		expect(isShareable({ ...PAGE_META, noindex: false })).toBe(true);
		expect(isShareable({ ...PAGE_META, noindex: true })).toBe(false);
		expect(isShareable(undefined)).toBe(false);
	});
});

describe('shareText', () => {
	it('puts the title over the address', () => {
		expect(shareText({ title: 'Winter Opening', url })).toBe(`Winter Opening\n${url}`);
	});

	it('keeps a title that exactly fills the post', () => {
		const title = 'a'.repeat(300 - length(url) - 1);

		expect(shareText({ title, url })).toBe(`${title}\n${url}`);
	});

	it('cuts a longer title by graphemes, so the post is 300 and no emoji splits', () => {
		const room = 300 - length(url) - 1;
		const text = shareText({ title: `${'👩🏽‍🎤'.repeat(room)} extra`, url });

		expect(length(text)).toBe(300);
		expect(text).toBe(`${'👩🏽‍🎤'.repeat(room - 1)}…\n${url}`);
	});

	it('drops the space before the ellipsis', () => {
		const room = 300 - length(url) - 1;
		const title = `${'a'.repeat(room - 2)} long tail`;

		expect(shareText({ title, url })).toBe(`${'a'.repeat(room - 2)}…\n${url}`);
	});

	it('leaves the title out when the address leaves no room for one', () => {
		const long = `https://localnetwork.test/@${'h'.repeat(271)}`;

		expect(length(long)).toBe(298);
		expect(shareText({ title: 'Winter Opening', url: long })).toBe(long);
	});
});

describe('composeIntentUrl', () => {
	it("is Bluesky's compose intent with the text escaped", () => {
		const href = composeIntentUrl('Drum & Bass #1 🦋\nhttps://localnetwork.test/a?b=c');

		expect(href).toBe(
			'https://bsky.app/intent/compose?text=Drum%20%26%20Bass%20%231%20%F0%9F%A6%8B%0Ahttps%3A%2F%2Flocalnetwork.test%2Fa%3Fb%3Dc'
		);
		expect(new URL(href).searchParams.get('text')).toBe('Drum & Bass #1 🦋\nhttps://localnetwork.test/a?b=c');
	});
});
