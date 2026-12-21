import { GroupNotices } from '../groups/notices';
import { GroupSessions } from '../groups/sessions';
import { type Logger, silentLogger } from '../logger';
import { type createTestServices, ROOT } from './core';
import type { FakeGroupHost } from './group-host';

/** Where the test's group spaces are registered to send their notices. */
export const NOTIFY_ENDPOINT = 'https://localnetwork.test';

/**
 * Local Network's group sessions and the notices their reads register for, over the test's database and `host`, as a
 * server starting up makes them. Every group's session is the test network's client for it.
 */
export function groupNotices(t: Awaited<ReturnType<typeof createTestServices>>, host: FakeGroupHost, logger?: Logger) {
	const log = logger ?? silentLogger;

	const groups: GroupSessions = new GroupSessions({
		db: t.db,
		logger: log,
		identity: host.identity,
		audit: t.audit,
		rootDid: ROOT,
		client: async (group) => t.net.client(group),
		approve: async () => 'atproto',
		notify: (space) => notices.registration(space),
		// Straight from the test's statuses, so a change shows at once rather than after AccountStatuses asks again.
		accountStatus: async (group) => t.accountStatus.get(group) ?? 'active'
	});

	const notices = new GroupNotices({
		db: t.db,
		logger: log,
		identity: host.identity,
		groups,
		notify: t.notifications.notify.bind(t.notifications),
		endpoint: NOTIFY_ENDPOINT
	});

	return { groups, notices };
}
