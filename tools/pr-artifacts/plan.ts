// What .github/workflows/pr-artifacts.yml publishes for a finished run, read from its workflow_run
// event as data: which pages, from which of the run's artifacts, on which open pull requests. A pull
// request is one whose head is still the run's commit, found among every open one the way pr-meta's
// enrich.ts finds them, so a fork's pull request is found too and a head that moved on gets nothing.
import { openPulls } from '../linear/event.ts';
import type { Client } from '../linear/graphql.ts';

/** The parts of a workflow_run event's run this reads. */
export interface Run {
	id: number;
	name: string;
	event: string;
	conclusion: string | null;
	head_sha: string;
	html_url: string;
}

/** The parts of a workflow_run event payload this reads. */
export interface Payload {
	workflow_run: Run;
}

/** A page the publisher builds: its name on the pull request and the run's artifacts it reads. */
export interface Kind {
	page: 'screenshots' | 'redraws' | 'summary';
	name: string;
	artifacts: string;
}

/** Story screenshots that didn't match their saved ones in a pull request's CI run (story-screenshots action). */
export const SCREENSHOTS: Kind = {
	page: 'screenshots',
	name: 'Story screenshots',
	artifacts: 'story-screenshot-diffs*'
};

/** The Lighthouse job's run summary (web-ci.yml): its scores and the assertions that failed. */
export const LIGHTHOUSE: Kind = { page: 'summary', name: 'Lighthouse', artifacts: 'lighthouse-summary' };

/** The locallibrary budgets job's run summary (locallibrary-ci.yml): each number against its base. */
export const BUDGETS: Kind = { page: 'summary', name: 'Budgets', artifacts: 'budgets-summary' };

/** Stories web-screenshots.yml drew differently from the branch's saved ones. */
export const REDRAWS: Kind = { page: 'redraws', name: 'Story redraws', artifacts: 'story-redraws' };

/** The pages a run can make: merge groups and pushes have no pull request, and a redraw that failed drew nothing. */
export const kindsOf = ({ name, event, conclusion }: Run): Kind[] => {
	if (name === 'CI' && event === 'pull_request') return [SCREENSHOTS, LIGHTHOUSE, BUDGETS];

	if (name === 'Web story screenshots' && event === 'workflow_dispatch' && conclusion === 'success') return [REDRAWS];

	return [];
};

export interface Plan {
	/** One download-artifact pattern for every kind's artifacts. */
	artifacts: string;
	pulls: number[];
	sha: string;
	run: number;
}

/** What to publish for the run, or undefined when there's nothing to publish it on. */
export const plan = async ({ workflow_run: run }: Payload, github: Client): Promise<Plan | undefined> => {
	const kinds = kindsOf(run);

	if (kinds.length === 0) return undefined;

	const names = kinds.map(({ artifacts }) => artifacts);
	// Braces match any of their patterns; a lone pattern goes without them, as `{name}` would match itself literally.
	const artifacts = names.length === 1 ? names[0] : `{${names.join(',')}}`;

	const pulls = (await openPulls(github))
		.filter(({ headRefOid }) => headRefOid === run.head_sha)
		.map(({ number }) => number);

	return pulls.length === 0 ? undefined : { artifacts, pulls, sha: run.head_sha, run: run.id };
};
