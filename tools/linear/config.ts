// The LOC team's Linear setup, as the repository wants it. `node tools/linear/cli.ts check` reports
// where the workspace differs from this, and `apply` changes the workspace to match. The event
// rules (event.ts) read the people and labels here too.
import type { Json } from './graphql.ts';

/** The repository whose pull requests the event rules read, and its default branch. */
export const REPOSITORY = { name: 'cutenode/localnetwork', defaultBranch: 'main' };

/** The Localnetwork team (`LOC`). */
export const TEAM = { id: '26c9ea6e-192d-4d76-95e1-e89e5ddb3a8f', key: 'LOC' };

/** The maintainer's two Linear users. An issue they filed or are assigned is ours. */
export const MAINTAINER = { id: '319dac83-a232-4af3-8d50-f292b66feae7', name: 'bnb' };

/** The maintainer's bot account, on Linear and on GitHub, which opens most of our pull requests. */
export const BOT = { id: 'e3a899a6-22c8-48f6-bedc-86bbdee9a92a', name: 'accountsbotandbang', login: 'botandbang' };

export const OURS = new Set([MAINTAINER.id, BOT.id]);

/**
 * Which state Linear's Git automation moves an issue to on each pull request event, for pull
 * requests into any branch. An event that isn't here has no rule: `mergeable` moved issues back
 * from In Review.
 */
export const GIT_AUTOMATION = {
	draft: 'In Progress',
	start: 'In Progress',
	review: 'In Review',
	merge: 'Done'
} satisfies Record<string, string>;

/** A team view, as customViewCreate takes it. */
export interface View {
	name: string;
	description: string;
	filterData: Json;
	shared: boolean;
}

export const VIEWS: View[] = [
	{
		name: 'In flight',
		description: 'Everything someone is working on right now, grouped by who. Check it before starting something new.',
		filterData: { state: { type: { eq: 'started' } } },
		shared: true
	}
];

/** An issue template: a heading for each section, with a line saying what goes in it. */
export interface Template {
	name: string;
	sections: [heading: string, hint: string][];
}

export const TEMPLATES: Template[] = [
	{
		name: 'Task',
		sections: [
			['Outcome', 'What changes for the person using it, in a sentence or two.'],
			['Where', 'The files and lines, as links.'],
			['How to test', 'What proves it works.'],
			['Lands after', 'Issues or PRs this waits for (also add them as "blocked by").'],
			[
				'Shared look',
				'Yes or no: does it change packages/tokens/ or apps/web/src/lib/ui/? If yes, list the open PRs whose screenshots it redraws.'
			]
		]
	}
];

/**
 * The team document pinned on LOC's page. Its text is the Markdown file, except under the
 * `stacks` heading, which event.ts writes from open pull requests.
 */
export const DOCUMENT = {
	id: '54903acb-18e5-4971-8b0e-d4bc74ef68ea',
	title: 'Working with bnb on Local Network',
	url: 'https://linear.app/localnetwork/document/working-with-bnb-on-local-network-36616ae68a7a',
	file: new URL('working-with-bnb.md', import.meta.url),
	stacks: '## Stacks open now'
};

/** Team labels this tool sets or reads. Their color and description come from .github/labels.yml. */
export const LABELS = { sharedLook: 'shared look', blockingContributor: 'blocking contributor' };

/**
 * The files whose changes redraw screenshots across the site, as .github/labeler/shared-look.yml
 * has them: the design tokens and shared UI, but not their stories, tests or saved screenshots.
 */
export const SHARED_LOOK = {
	in: /^(packages\/tokens|apps\/web\/src\/lib\/ui)\//,
	out: /(\.(stories|test)\.|\/__screenshots__\/)/
};
