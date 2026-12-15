import { isValidDid } from '@atproto/syntax';
import { decidedNotice } from '#lib/requests.ts';
import { requireStaff } from '#lib/server/http.ts';
import { isRequestKind } from '#lib/server/services/requests.ts';
import type { RequestStatus } from '#lib/types.ts';
import type { PageServerLoad } from './$types';

const STATUSES = [
	'pending',
	'changes_requested',
	'approved',
	'rejected',
	'withdrawn'
] as const satisfies readonly RequestStatus[];

export const load: PageServerLoad = async ({ locals, url }) => {
	requireStaff(locals, url);
	const { app } = locals;
	const statusParam = url.searchParams.get('status') ?? 'pending';

	const status = statusParam === 'all' ? undefined : (STATUSES.find((value) => value === statusParam) ?? 'pending');

	const kindParam = url.searchParams.get('kind');
	const kind = isRequestKind(kindParam) ? kindParam : undefined;

	const requesterParam = url.searchParams.get('requester') ?? '';
	const requester = isValidDid(requesterParam) ? requesterParam : undefined;

	const [requests, counts, account] = await Promise.all([
		app.requests.list({ status, kind, requester, limit: 200 }),
		app.requests.counts({ requester }),
		requester ? app.accounts.view(requester) : null
	]);

	return {
		requests,
		counts,
		status: status ?? 'all',
		kind: kind ?? '',
		requester: account,
		decided: decidedNotice(url.searchParams.get('decided'))
	};
};
