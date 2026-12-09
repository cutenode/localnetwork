// The pinned team document: static text from working-with-bnb.md, with the stacks section's body
// written from open pull requests.
import { readFileSync } from 'node:fs';
import { DOCUMENT } from './config.ts';

/** The text before the stacks section's body, the body, and the text from the next heading on. */
const split = (content: string): [string, string, string] => {
	const heading = content.indexOf(DOCUMENT.stacks);

	if (heading === -1) throw new Error(`The document has no "${DOCUMENT.stacks}" heading`);

	const start = heading + DOCUMENT.stacks.length;

	const next = content.indexOf('\n## ', start);

	const end = next === -1 ? content.length : next;

	return [content.slice(0, start), content.slice(start, end), content.slice(end)];
};

/** The document as it would be with `body` under the stacks heading. */
export const withStacks = (content: string, body: string): string => {
	const [before, , after] = split(content);

	const section = body.trim() === '' ? '' : `\n\n${body.trim()}`;

	return `${before}${section}\n${after}`.trim();
};

/** The stacks section's body. */
export const stacksOf = (content: string): string => split(content)[1].trim();

/** The document without the stacks section's body, for comparing with the checked-in text. */
export const staticText = (content: string): string => withStacks(content, '');

export const checkedIn = (): string => staticText(readFileSync(DOCUMENT.file, 'utf8'));
