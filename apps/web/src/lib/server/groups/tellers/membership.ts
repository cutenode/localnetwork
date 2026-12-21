import { ATGRP } from '#lib/nsid.ts';
import { isValidRecord } from '../../atproto/lexicons';
import { nowIso } from '../../db';
import type { Teller } from '../notices';

/**
 * A membership the group wrote in its members space, which is how its host admits someone, in Local Network or another
 * app. The member hears they joined, once per admission. A change of roles rewrites it, and tells nobody.
 */
export default {
	collection: ATGRP.membership,
	tell: ({ group, kind, handle, spaceType, repo, rkey, uri, cid, created, value }) => {
		const isAdmission = created && spaceType === ATGRP.members && repo === group;

		if (!isAdmission || !isValidRecord(ATGRP.membership, value)) return null;

		return {
			kind: 'group.joined',
			// A membership's key is its member's DID.
			to: [rkey],
			// Someone who leaves and is admitted again hears of it again.
			key: `${uri}#${cid}`,
			subject: group,
			data: { group, kind, handle },
			href: '/dashboard',
			// When Local Network heard of it, since nothing is kept from the membership.
			at: nowIso()
		};
	}
} satisfies Teller;
