import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { load, runSteps, type Step, standIns } from './run-steps.ts';

const steps = load<{ jobs: Record<string, { steps: Step[] }> }>('.github/workflows/web-scheduled.yml').jobs[
	'happyview-version'
].steps;

// Production's /config is the CONFIG variable, and yq reads the pin only as the runner's yq is asked to.
const stand = standIns({
	curl: '#!/bin/sh\nprintf %s "$CONFIG"\n',
	yq: '#!/bin/sh\n[ "$*" = "-e -p toml -oy .happyview.version happyview/happyview.toml" ] && echo 3.0.0-beta.25\n'
});

afterAll(stand.remove);

beforeEach(stand.reset);

const PINNED = '3.0.0-beta.25';

const TITLE = 'HappyView in production differs from what we pin';

const OPEN = { number: 812, title: TITLE };

const body = (live: string, spaces: boolean) =>
	`Production (https://happyview.localnetwork.computer/config) runs HappyView ${live}, and apps/web/happyview/happyview.toml pins ${PINNED}. Changelog: https://github.com/gamesgamesgamesgamesgames/happyview/releases/tag/v${live}\n\nHappyView spaces: ${spaces} (they stay off; our spaces live on PDSes).\n\nTo move the pin, change the version in happyview.toml and the image tag in apps/web/scripts/lib/happyview.ts, then run hpy happyview check in apps/web/happyview to update happyview.lock.`;

/** Runs the job's steps with production on `live`, these issues open, and the open one's body `view`. */
const run = (live: string, spaces: boolean, open: { number: number; title: string }[], view = '') => {
	runSteps(
		steps,
		{
			...stand.env,
			CONFIG: JSON.stringify({ version: live, features: { spaces } }),
			ISSUES: JSON.stringify(open),
			VIEW: view
		},
		{ 'github.repository': 'cutenode/localnetwork' }
	);

	return stand.calls();
};

describe('the HappyView version issue', () => {
	it('closes once production runs the pinned version with spaces off', () => {
		expect(run(PINNED, false, [OPEN])).toEqual([
			[
				'issue',
				'close',
				'812',
				'--comment',
				`Production runs ${PINNED}, the pinned version, with HappyView's spaces off.`
			]
		]);
	});

	it('opens when production moves on', () => {
		expect(run('3.0.0-beta.26', false, [])).toEqual([
			[
				'issue',
				'create',
				'--title',
				TITLE,
				'--label',
				'dependencies',
				'--label',
				'web',
				'--body',
				body('3.0.0-beta.26', false)
			]
		]);
	});

	it('rewrites the open one, with a comment, when what differs changes', () => {
		expect(run(PINNED, true, [OPEN], body('3.0.0-beta.26', false))).toEqual([
			['issue', 'edit', '812', '--body', body(PINNED, true)],
			[
				'issue',
				'comment',
				'812',
				'--body',
				`Production now runs ${PINNED} with HappyView spaces true: https://github.com/gamesgamesgamesgamesgames/happyview/releases/tag/v${PINNED}`
			]
		]);
	});

	it('leaves the open one alone while nothing new differs', () => {
		expect(run('3.0.0-beta.26', false, [OPEN], body('3.0.0-beta.26', false))).toEqual([]);
	});
});
