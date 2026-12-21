/** The site's name: after each page's title, and what link previews name the site. */
export const SITE_NAME = 'Local Network';

/** The picture a link preview shows for a page. */
export type PageImage = {
	/** An absolute URL. */
	url: string;
	/** What's in the picture, for people who can't see it. */
	alt: string;
	/** Known for the cards the site draws (2400×1260, or 1200×630 when that was too heavy); a stored picture's size isn't. */
	width?: number;
	height?: number;
};

/** A clip a link preview plays (an MP4 encoded as `og/clip-encode.json` says). */
export type PageVideo = { url: string; width: number; height: number };

/**
 * What a public page tells link previews and search engines about itself. Its server load returns one and the root
 * layout writes it into the head, so it's in the HTML crawlers read: they run no JavaScript, so nothing streamed or
 * set in the browser reaches them.
 */
export type PageMeta = {
	/** The page's own name, without the site's. */
	title: string;
	/** The `<title>`, when it isn't the title followed by the site's name. */
	documentTitle?: string;
	description: string;
	/** The page's canonical address, absolute. */
	url: string;
	/** `video.other` with a `video`, which Discord needs to play it. */
	type: 'website' | 'profile' | 'music.song' | 'music.playlist' | 'video.other';
	image?: PageImage;
	/** A short muted MP4 link previews can play, at an absolute URL, with `image` as its poster. */
	video?: PageVideo;
	/** Keeps search engines from listing a page only its managers and staff can see. */
	noindex?: boolean;
};
