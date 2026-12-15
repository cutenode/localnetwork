import Bowser from 'bowser';

/**
 * "Chrome 141, macOS" from a User-Agent header, or undefined when it names no browser. On the server, so pages that
 * show one (a bug report, the sessions on Your data) don't ship the parser.
 */
export function browserLabel(userAgent: string | null | undefined): string | undefined {
	if (!userAgent) return undefined;
	const { browser, os } = Bowser.parse(userAgent);

	if (!browser.name) return undefined;
	const major = browser.version?.split('.')[0];

	// Browsers freeze the OS version in the User-Agent (Chrome says macOS 10.15 on every Mac), so only its name goes in.
	return [[browser.name, major].filter(Boolean).join(' '), os.name].filter(Boolean).join(', ');
}
