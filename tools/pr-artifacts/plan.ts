// What .github/workflows/pr-artifacts.yml publishes for a finished run, read from its workflow_run
// event as data: which page, from which of the run's artifacts, on which open pull requests. A pull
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
	page: 'screenshots' | 'redraws';
	name: string;
	artifacts: string;
}

/** Story screenshots that didn't match their saved ones in a pull request's CI run (story-screenshots action). */
export const SCREENSHOTS: Kind = {
	page: 'screenshots',
	name: 'Story screenshots',
	artifacts: 'story-screenshot-diffs*'
};

/** Stories web-screenshots.yml drew differently from the branch's saved ones. */
export const REDRAWS: Kind = { page: 'redraws', name: 'Story redraws', artifacts: 'story-redraws' };

/** The page a run makes, if any: merge groups and pushes have no pull request, and a redraw that failed drew nothing. */
export const kindOf = ({ name, event, conclusion }: Run): Kind | undefined => {
	if (name === 'CI' && event === 'pull_request') return SCREENSHOTS;

	if (name === 'Web story screenshots' && event === 'workflow_dispatch' && conclusion === 'success') return REDRAWS;

	return undefined;
};

export interface Plan extends Kind {
	pulls: number[];
	sha: string;
	run: number;
}

/** What to publish for the run, or undefined when there's nothing to publish it on. */
export const plan = async ({ workflow_run: run }: Payload, github: Client): Promise<Plan | undefined> => {
	const kind = kindOf(run);

	if (kind === undefined) return undefined;

	const pulls = (await openPulls(github))
		.filter(({ headRefOid }) => headRefOid === run.head_sha)
		.map(({ number }) => number);

	return pulls.length === 0 ? undefined : { ...kind, pulls, sha: run.head_sha, run: run.id };
};
