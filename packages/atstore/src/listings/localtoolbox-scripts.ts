// Which of localtoolbox's content scripts a page gets, and when, read from its manifest as Chrome
// reads it, so the listing loads what a real tab would and nothing meant for other hosts.
import { MatchPattern } from '@webext-core/match-patterns';

/** A manifest's content script entry, as far as the listing reads one. */
interface ContentScript {
	matches: string[];
	js?: string[];
	css?: string[];
	run_at?: 'document_start' | 'document_end' | 'document_idle';
}

export interface Manifest {
	content_scripts: ContentScript[];
}

/**
 * The files the entries matching `url` load, each in the manifest's order: the scripts that run
 * before the page's own (document_start, as page-data.js has to, to see the page's requests), the
 * stylesheets, and the scripts that run once it has loaded.
 */
export function contentScripts({ content_scripts }: Manifest, url: string) {
	const matching = content_scripts.filter(({ matches }) =>
		matches.some((match) => new MatchPattern(match).includes(url))
	);

	const early = matching.filter((entry) => entry.run_at === 'document_start');
	const late = matching.filter((entry) => entry.run_at !== 'document_start');

	return {
		start: early.flatMap((entry) => entry.js ?? []),
		css: matching.flatMap((entry) => entry.css ?? []),
		js: late.flatMap((entry) => entry.js ?? [])
	};
}
