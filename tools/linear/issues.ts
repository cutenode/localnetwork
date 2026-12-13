// Which LOC issues a pull request names, the way Linear's GitHub integration links them: one of its
// magic words before `LOC-123` in the description (https://linear.app/docs/github#magic-words), or
// the identifier in the branch name (`bnb/loc-123-...`, from "Copy git branch name").

/** Linear's closing and non-closing magic words, as .github/workflows/pr-issue.yml lists them. */
export const MAGIC_WORDS = [
	'close',
	'closes',
	'closed',
	'closing',
	'fix',
	'fixes',
	'fixed',
	'fixing',
	'resolve',
	'resolves',
	'resolved',
	'resolving',
	'complete',
	'completes',
	'completed',
	'completing',
	'implement',
	'implements',
	'implemented',
	'implementing',
	'linear issue',
	'ref',
	'refs',
	'references',
	'part of',
	'contributes to',
	'toward',
	'towards'
];

const words = MAGIC_WORDS.map((word) => word.replace(' ', '\\s+')).join('|');

// The template's hints are HTML comments, and their example references would count, so a comment
// (up to its end, or the end of the text) is matched first and named nothing.
const inBody = new RegExp(`<!--[\\s\\S]*?(?:-->|$)|(?:^|[^\\p{L}\\p{N}_])(?:${words})\\s+(loc-\\d+)`, 'giu');

const inBranch = /(?:^|[^a-z0-9])(loc-\d+)(?![0-9])/gi;

/** The identifiers a pull request names, as `LOC-123`, each once, in the order they appear. */
export const namedIssues = (body: string | null, branch: string): string[] => {
	const found = [...(body ?? '').matchAll(inBody), ...branch.matchAll(inBranch)].flatMap(([, id]) =>
		id === undefined ? [] : [id.toUpperCase()]
	);

	return [...new Set(found)];
};
