import { page } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { stubFormAction } from '#lib/testing/form-action.ts';
import type { FlagGroupView, FlagView, StaffMember } from '#lib/types.ts';
import FlagGroupTable from './FlagGroupTable.svelte';
import FlagTable from './FlagTable.svelte';
import StaffPermissions from './StaffPermissions.svelte';
import StaffTable from './StaffTable.svelte';

afterEach(() => {
	vi.unstubAllGlobals();
});

const flag = (gates: Partial<FlagView>): FlagView => ({
	key: 'parityCanary',
	description: 'Gates nothing.',
	type: 'ops',
	showsOn: [],
	enabled: true,
	signedOut: false,
	everyone: false,
	percentage: 0,
	groups: [],
	accounts: [],
	updatedAt: null,
	readyToRemove: false,
	...gates
});

const group = (fields: Partial<FlagGroupView>): FlagGroupView => ({
	rkey: '3lzy2ji4nms2z',
	name: 'Beta',
	description: null,
	members: [],
	flags: [],
	...fields
});

describe('FlagTable', () => {
	it('says signed-out visitors come next once a release flag has every account, and nothing once they have it', async () => {
		const screen = await render(FlagTable, { flags: [flag({ type: 'release', everyone: true })] });

		await expect.element(page.getByText('Signed-out visitors next').first()).toBeInTheDocument();

		const others: Partial<FlagView>[] = [
			{ type: 'release', everyone: true, signedOut: true },
			{ type: 'ops', everyone: true },
			{ type: 'release', percentage: 100, enabled: false }
		];

		for (const gates of others) {
			await screen.rerender({ flags: [flag(gates)] });
			await expect.element(page.getByText('Signed-out visitors next').first()).not.toBeInTheDocument();
		}
	});

	it("shows a release flag's remove-by date", async () => {
		await render(FlagTable, { flags: [flag({ type: 'release', removeBy: '2027-02-12' })] });

		await expect.element(page.getByText('Remove by Feb 12, 2027').first()).toBeInTheDocument();
	});

	it.each<[string, Partial<FlagView>, string]>([
		['off', {}, 'Off'],
		['on for everyone, whatever else is set', { everyone: true, signedOut: true, percentage: 20 }, 'Everyone'],
		['every account, before signed-out visitors', { type: 'release', everyone: true }, 'Every account'],
		['signed-out visitors on top of every account', { type: 'release', percentage: 100, signedOut: true }, 'Everyone'],
		['every account at 100%', { type: 'release', percentage: 100 }, 'Every account'],
		['a share of accounts', { percentage: 25 }, '25%'],
		[
			'one group and one account',
			{ groups: [{ rkey: 'a', name: 'Beta' }], accounts: [{ did: 'did:plc:a', handle: null }] },
			'1 group · 1 account'
		],
		[
			'several accounts',
			{
				accounts: [
					{ did: 'did:plc:a', handle: null },
					{ did: 'did:plc:b', handle: null }
				]
			},
			'2 accounts'
		]
	])('says who a flag is on for: %s', async (_, gates, expected) => {
		await render(FlagTable, { flags: [flag(gates)] });

		await expect.element(page.getByText(expected, { exact: true }).first()).toBeInTheDocument();
	});

	it('says a flag is off for everyone, and what it keeps for when it is back on', async () => {
		const { rerender } = await render(FlagTable, {
			flags: [
				flag({ enabled: false, everyone: true, signedOut: true, percentage: 25, groups: [{ rkey: 'a', name: 'Beta' }] })
			]
		});

		await expect.element(page.getByText('Off for everyone', { exact: true }).first()).toBeInTheDocument();
		await expect.element(page.getByText('Kept: Everyone', { exact: true }).first()).toBeInTheDocument();

		await rerender({ flags: [flag({ enabled: false })] });

		await expect.element(page.getByText('Off for everyone', { exact: true }).first()).toBeInTheDocument();
		await expect.element(page.getByText('Kept:', { exact: false })).not.toBeInTheDocument();
	});

	it('marks a flag that is ready to come out of the code', async () => {
		const { rerender } = await render(FlagTable, { flags: [flag({ everyone: true, readyToRemove: true })] });

		await expect.element(page.getByText('Ready to remove').first()).toBeInTheDocument();

		await rerender({ flags: [flag({ everyone: true })] });

		await expect.element(page.getByText('Ready to remove')).not.toBeInTheDocument();
	});

	it('links each flag to its page, and says so when there are none', async () => {
		const { rerender } = await render(FlagTable, { flags: [flag({ updatedAt: '2026-11-02T10:00:00Z' })] });

		await expect
			.element(page.getByRole('link', { name: 'parityCanary' }).first())
			.toHaveAttribute('href', '/admin/flags/parityCanary');

		await rerender({ flags: [] });

		await expect.element(page.getByText('No flags yet.', { exact: false })).toBeInTheDocument();
	});
});

describe('FlagGroupTable', () => {
	it('shows who is in a group and which flags use it', async () => {
		await render(FlagGroupTable, {
			groups: [
				group({ description: 'Early', members: [{ did: 'did:plc:a', handle: 'a.test' }], flags: ['parityCanary'] })
			]
		});

		await expect
			.element(page.getByRole('link', { name: 'Beta' }).first())
			.toHaveAttribute('href', '/admin/flags/groups/3lzy2ji4nms2z');
		await expect.element(page.getByText('Early').first()).toBeInTheDocument();
		await expect.element(page.getByText('parityCanary').first()).toBeInTheDocument();
	});

	it("counts a group's accounts", async () => {
		const member = (did: string) => ({ did, handle: null });
		const { rerender } = await render(FlagGroupTable, { groups: [group({ members: [member('did:plc:a')] })] });

		await expect.element(page.getByText('1 account', { exact: false }).first()).toBeInTheDocument();

		await rerender({ groups: [group({ members: [member('did:plc:a'), member('did:plc:b')] })] });

		await expect.element(page.getByText('2 accounts', { exact: false }).first()).toBeInTheDocument();
	});

	it('says when a group is unused, and when there are no groups', async () => {
		const { rerender } = await render(FlagGroupTable, { groups: [group({})] });

		await expect.element(page.getByText('No flags').first()).toBeInTheDocument();

		await rerender({ groups: [] });

		await expect.element(page.getByText('No groups yet.')).toBeInTheDocument();
	});
});

describe('StaffTable', () => {
	const member = (fields: Partial<StaffMember>): StaffMember => ({
		did: 'did:plc:mod',
		handle: 'mod.test',
		role: 'moderator',
		permissions: [],
		grantedBy: 'did:plc:ada',
		note: null,
		createdAt: '2026-10-12T10:00:00Z',
		bootstrap: false,
		...fields
	});

	it('posts what was ticked, for that moderator', async () => {
		const server = stubFormAction();
		await render(StaffPermissions, { member: member({ permissions: ['flags'] }) });

		await page.getByRole('checkbox', { name: 'Flag groups' }).click();
		await page.getByRole('button', { name: 'Save' }).click();
		await expect.poll(() => server.sent.length).toBe(1);

		expect(server.sent[0].get('did')).toBe('did:plc:mod');
		expect(server.sent[0].getAll('permissions')).toEqual(['flags', 'flagGroups']);
		server.answer();
	});

	it('ticks the permissions a moderator holds', async () => {
		await render(StaffTable, { staff: [member({ permissions: ['flags'] })], viewer: 'did:plc:ada' });

		await expect.element(page.getByRole('checkbox', { name: 'Flags', exact: true }).first()).toBeChecked();
		await expect.element(page.getByRole('checkbox', { name: 'Flag groups' }).first()).not.toBeChecked();
	});

	it('offers an admin no permissions, since they hold them all', async () => {
		await render(StaffTable, {
			staff: [member({ role: 'admin', permissions: ['flags', 'flagGroups'] })],
			viewer: 'did:plc:ada'
		});

		await expect.element(page.getByRole('checkbox', { name: 'Flags', exact: true })).not.toBeInTheDocument();
	});
});
