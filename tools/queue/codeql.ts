// The CodeQL languages a dispatch of codeql.yml for a pull request's head reuses main's analysis of
// its merge base for: those none of whose files the pull request changed, by ci.yml's codeql_*
// filters, as its scope step decides for the pull request's own run (LOC-1847). Loaded only for
// this command, as it needs the root's dependencies.
//
//   git diff -z --name-only --no-renames <merge base> <head> | node tools/queue/cli.ts codeql-unchanged
//       prints `unchanged=["actions",...]`
import { filterPaths, selected } from '../ci-filters.ts';

/** codeql.yml's languages, each by the ci.yml filter of the files CodeQL reads for it. */
export const LANGUAGES = {
	actions: 'codeql_actions',
	'javascript-typescript': 'codeql_javascript',
	rust: 'codeql_rust'
};

/** The languages none of whose files are in `files`. */
export function unchanged(files: string[]): string[] {
	return Object.entries(LANGUAGES).flatMap(([language, filter]) =>
		selected(filterPaths(filter), files) === undefined ? [language] : []
	);
}
