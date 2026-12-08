// Runs before HappyView stores a computer.localnetwork.epk event: press kits of the root's projects, the root's own and
// legacy ones by the project's managers, kept as written.
//
// Jetstream sends every account's press kits, and anyone can write one naming any project. The root holds press kits
// for the project's managers, and a legacy one stays until it moves to the root. That's all the site reads (it checks
// again, so a manager who leaves takes theirs off the site), and the app checks each one against its lexicon.
import type { RecordCtx } from 'happyview:ctx';
import type { Event } from 'happyview:lexicons/computer.localnetwork.epk';
import { rootProject } from '../../../lib/directory';
import { rootDid } from '../../../lib/env';
import { skipOnError } from '../../../lib/record-scripts/skip';
import { type Decision, isString, managedBy, recordOf } from '../../../lib/records';

export default async function handle(input: Event, ctx: RecordCtx): Promise<Decision> {
	return skipOnError(input.uri, async () => {
		if (input.action === 'delete') return true;
		const { project } = recordOf(input);

		if (!isString(project)) return null;
		const root = rootDid(ctx.env);
		const found = await rootProject(root, project);

		return found && (input.did === root || managedBy(found, input.did)) ? true : null;
	});
}
