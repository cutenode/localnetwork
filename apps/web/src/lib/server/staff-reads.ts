import type { StaffRead } from '#lib/types.ts';
import type { AuditAction } from './audit/log';
import type { Core } from './core';

/** How many staff reads a page lists. */
const SHOWN = 10;

/**
 * The latest staff reads of `subject` that the audit log keeps as `action`, newest first: what the people it's about
 * see as receipts.
 */
export async function staffReads(core: Core, action: AuditAction, subject: string): Promise<StaffRead[]> {
	const entries = await core.audit.list({ action, subject, limit: SHOWN });
	const accounts = await core.accounts.views(entries.map((entry) => entry.actorDid));

	return entries.map((entry) => ({ staff: accounts.get(entry.actorDid), at: entry.createdAt }));
}
