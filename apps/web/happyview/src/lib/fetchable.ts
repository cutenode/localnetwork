// Which URLs the public queries may fetch. A DID's document names its own PDS, so anyone can point a read at any
// host. HappyView refuses non-public addresses on every hop of a script's request, after DNS and on each redirect
// (https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.25/src/outbound.rs), but it trusts names an
// operator lists in ALLOW_PRIVATE_HOSTS by name, and those are usually single-label or .internal names. This refuses
// them on the first hop; a redirect to a listed host is the one way left. QuickJS has no URL, hence the pattern.

/** `https://`, a host of letters, digits, dots and dashes, port 443 or none, then a path, query, fragment or the end. */
const HTTPS = /^https:\/\/([0-9a-z.-]+)(?::443)?(?=[/?#]|$)/;

/** A DNS label: letters, digits and inner dashes. */
const LABEL = /^[0-9a-z](?:[0-9a-z-]*[0-9a-z])?$/;

/** A URL parser reads a host whose last label is a number (decimal, octal or hex) as an IPv4 address. */
const NUMBER = /^(?:\d+|0x[0-9a-f]*)$/;

/** Names that only resolve on a private network, or never. */
const PRIVATE_SUFFIXES = ['local', 'localhost', 'internal', 'test', 'invalid', 'example', 'home.arpa', 'lan'];

/** Whether a query may fetch `url`: https to a named public host on the default port, with no userinfo. */
export function isFetchable(url: string): boolean {
	const host = HTTPS.exec(url.toLowerCase())?.[1];

	if (!host) return false;

	const labels = host.split('.');
	const isNamed = labels.length > 1 && labels.every((label) => LABEL.test(label)) && !NUMBER.test(labels.at(-1) ?? '');

	return isNamed && !PRIVATE_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}
