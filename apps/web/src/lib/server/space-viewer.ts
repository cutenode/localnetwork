import { type Capability, capabilitiesIn, type SpaceKind } from '#lib/capabilities.ts';
import type { SpacePerson } from '#lib/types.ts';

/** Who the viewer is to a space: its people as they may see them, what they can do in it, and whether they're inside. */
export type SpaceViewer = { people: SpacePerson[]; can: Capability[]; inside: boolean };

/**
 * What the signed-in viewer is to a party's or venue's space, for any page that shows one (LOC-646). `people`
 * holds hidden people only for its own people and staff (SharedSpaces.people). `can` is the viewer's own capabilities
 * from their person record, the ones `kind` offers; staff who aren't one of its people get theirs from pageContext.
 * Its people and staff are `inside`, which is who sees what isn't public yet.
 */
export async function spaceViewer(
	locals: Pick<App.Locals, 'app' | 'viewer'>,
	kind: SpaceKind,
	space: string
): Promise<SpaceViewer> {
	const { app, viewer } = locals;
	const people = await app.sharedSpaces.people(space, viewer);
	const person = people.find((someone) => someone.did === viewer?.did);

	return {
		people,
		can: person ? capabilitiesIn(kind, person.capabilities) : [],
		inside: !!person || !!viewer?.isStaff
	};
}
