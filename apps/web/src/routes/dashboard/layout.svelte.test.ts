import { createRawSnippet } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { flagsOff } from '#lib/testing/flags.ts';
import { listen, readThrough } from '#lib/testing/spoken.ts';
import type { Viewer } from '#lib/types.ts';
import Layout from './+layout.svelte';

const children = createRawSnippet(() => ({ render: () => '<p>Page</p>' }));

const viewer = (isStaff: boolean): Viewer => ({
	did: 'did:plc:neon',
	handle: 'neon.test',
	roles: isStaff ? ['moderator'] : [],
	isAdmin: false,
	isStaff,
	spacesCapable: true
});

const calendarOn = { ...flagsOff, dashboardCalendar: true };

const menu = async () => {
	await page.getByRole('button', { name: 'Dashboard menu' }).click();

	return page.getByRole('dialog', { name: 'Dashboard menu' });
};

it("lists the sections and everything that is the viewer's own", async () => {
	await render(Layout, {
		params: {},
		data: {
			viewer: viewer(false),
			pendingRequests: 0,
			unread: 0,
			waiting: 0,
			needs: [],
			access: Promise.resolve([]),
			sections: Promise.resolve(null),
			flags: calendarOn
		},
		children
	});
	const nav = await menu();

	for (const [name, href] of [
		['Overview', '/dashboard'],
		['Inbox', '/dashboard/inbox'],
		['Bookings', '/dashboard/bookings'],
		['Calendar', '/dashboard/calendar'],
		['Planner', '/dashboard/planner'],
		['Account', '/dashboard/account']
	]) {
		await expect.element(nav.getByRole('link', { name, exact: true })).toHaveAttribute('href', href);
	}

	for (const name of ['Review requests', 'Activity', 'Your data']) {
		await expect.element(nav.getByRole('link', { name })).not.toBeInTheDocument();
	}

	const yours = nav.getByRole('list', { name: 'Yours' });
	await expect.element(yours.getByRole('link', { name: 'You', exact: true })).toHaveAttribute('href', '/@me');
	await expect.element(nav.getByRole('link', { name: /Staff console/ })).not.toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'View site' })).not.toBeInTheDocument();
	// Without a profile the planner shows on its own; the Promoter section waits until it's turned on.
	await expect.element(nav.getByRole('list', { name: 'Promoter' })).not.toBeInTheDocument();
});

it('adds the staff console, with the requests waiting, for staff', async () => {
	await render(Layout, {
		params: {},
		data: {
			viewer: viewer(true),
			pendingRequests: 4,
			unread: 0,
			waiting: 0,
			needs: [],
			access: Promise.resolve([]),
			sections: Promise.resolve(null)
		},
		children
	});
	const nav = await menu();

	await expect.element(nav.getByRole('link', { name: 'Staff console 4' })).toHaveAttribute('href', '/admin');
});

it('marks the inbox with a dot, not a count, while something is unread', async () => {
	await render(Layout, {
		params: {},
		data: {
			viewer: viewer(false),
			pendingRequests: 0,
			unread: 3,
			waiting: 0,
			needs: [],
			access: Promise.resolve([]),
			sections: Promise.resolve(null)
		},
		children
	});
	const nav = await menu();

	await expect.element(nav.getByRole('link', { name: 'Inbox Unread' })).toHaveAttribute('href', '/dashboard/inbox');
});

it('counts everything waiting on the viewer on Overview, press kit asks once they arrive', async () => {
	const row = (key: string) => ({
		key,
		scope: 'Neon Tide',
		title: key,
		detail: '',
		href: '/dashboard',
		action: 'Reply'
	});

	await render(Layout, {
		params: {},
		data: {
			viewer: viewer(false),
			pendingRequests: 0,
			unread: 0,
			waiting: 1,
			needs: [row('a')],
			access: Promise.resolve([row('b')]),
			sections: Promise.resolve(null)
		},
		children
	});

	await expect.element(page.getByRole('link', { name: 'Overview 2' }).first()).toHaveAttribute('href', '/dashboard');
});

it('offers to start a party while spacePages is on', async () => {
	const open = async (spacePages: boolean) => {
		cleanup();

		await render(Layout, {
			params: {},
			data: {
				viewer: viewer(false),
				pendingRequests: 0,
				flags: { ...flagsOff, spacePages },
				unread: 0,
				waiting: 0,
				needs: [],
				access: Promise.resolve([]),
				sections: Promise.resolve(null)
			},
			children
		});

		return (await menu()).getByRole('list', { name: 'Yours' });
	};

	await expect
		.element((await open(true)).getByRole('link', { name: 'Start a party' }))
		.toHaveAttribute('href', '/party/new');
	const off = await open(false);
	await expect.element(off.getByRole('link', { name: 'Start a party' })).not.toBeInTheDocument();
	expect(off.getByRole('link').elements()).toHaveLength(1);
});

it('shows a DJ their press kits and a promoter their Promoter section, by the sections their profile has on', async () => {
	const open = async (sections: { performer: boolean; promoter: boolean }) => {
		cleanup();

		await render(Layout, {
			params: {},
			data: {
				viewer: viewer(false),
				pendingRequests: 0,
				unread: 0,
				waiting: 0,
				needs: [],
				access: Promise.resolve([]),
				sections: Promise.resolve(sections)
			},
			children
		});

		return menu();
	};

	let nav = await open({ performer: false, promoter: true });
	const promoter = nav.getByRole('list', { name: 'Promoter' });
	await expect.element(promoter.getByRole('link', { name: 'Book DJs' })).toHaveAttribute('href', '/dashboard/promoter');
	await expect.element(promoter.getByRole('link', { name: 'Planner' })).toHaveAttribute('href', '/dashboard/planner');
	await expect.element(nav.getByRole('link', { name: 'You', exact: true })).toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Press kits' })).not.toBeInTheDocument();

	nav = await open({ performer: true, promoter: false });
	await expect.element(nav.getByRole('link', { name: 'Press kits' })).toHaveAttribute('href', '/dashboard/press-kits');
	await expect.element(nav.getByRole('list', { name: 'Promoter' })).not.toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Book DJs' })).not.toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Planner' })).not.toBeInTheDocument();
});

it('leaves Calendar out while dashboardCalendar is off', async () => {
	await render(Layout, {
		params: {},
		data: {
			viewer: viewer(false),
			pendingRequests: 0,
			unread: 0,
			waiting: 0,
			needs: [],
			access: Promise.resolve([]),
			sections: Promise.resolve(null)
		},
		children
	});
	const nav = await menu();

	await expect.element(nav.getByRole('link', { name: 'Bookings', exact: true })).toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Calendar', exact: true })).not.toBeInTheDocument();
});

describe('read by a screen reader', () => {
	const data = {
		viewer: viewer(false),
		pendingRequests: 0,
		unread: 1,
		waiting: 2,
		needs: [],
		access: Promise.resolve([]),
		sections: Promise.resolve(null),
		flags: calendarOn
	};

	it('reads the sections as one navigation landmark, in groups, with the count and dot on their links', async () => {
		await render(Layout, { params: {}, data, children });

		expect(await readThrough(page.getByRole('navigation', { name: 'Dashboard', exact: true }).element())).toEqual([
			'navigation, Dashboard',
			'list',
			'listitem, level 1, position 1, set size 4',
			'link, Overview 2',
			'Overview',
			'2',
			'end of link, Overview 2',
			'end of listitem, level 1, position 1, set size 4',
			'listitem, level 1, position 2, set size 4',
			'link, Inbox Unread',
			'Inbox',
			'Unread',
			'end of link, Inbox Unread',
			'end of listitem, level 1, position 2, set size 4',
			'listitem, level 1, position 3, set size 4',
			'link, Bookings',
			'Bookings',
			'end of link, Bookings',
			'end of listitem, level 1, position 3, set size 4',
			'listitem, level 1, position 4, set size 4',
			'link, Calendar',
			'Calendar',
			'end of link, Calendar',
			'end of listitem, level 1, position 4, set size 4',
			'end of list',
			'list',
			'listitem, level 1, position 1, set size 1',
			'link, Planner',
			'Planner',
			'end of link, Planner',
			'end of listitem, level 1, position 1, set size 1',
			'end of list',
			'paragraph',
			'Yours',
			'end of paragraph',
			'list, Yours',
			'listitem, level 1, position 1, set size 1',
			'link, You',
			'You',
			'end of link, You',
			'end of listitem, level 1, position 1, set size 1',
			'end of list, Yours',
			'list',
			'listitem, level 1, position 1, set size 1',
			'link, Account',
			'Account',
			'end of link, Account',
			'end of listitem, level 1, position 1, set size 1',
			'end of list',
			'end of navigation, Dashboard'
		]);
	});

	it('opens the phone menu as a dialog that starts on Close, and goes back to the menu button on Escape', async () => {
		const { container } = await render(Layout, { params: {}, data, children });
		const dialog = page.getByRole('dialog', { name: 'Dashboard menu' });

		const heard = await listen(container, async (reader) => {
			await page.getByRole('button', { name: 'Dashboard menu' }).click();
			await expect.element(dialog).toBeVisible();
			await reader.next();
			await reader.next();
			await reader.next();
			await userEvent.keyboard('{Escape}');
			await expect.element(dialog).not.toBeInTheDocument();
		});

		expect(heard).toEqual([
			'button, Dashboard menu, not expanded, has popup dialog',
			'dialog, Dashboard menu',
			'button, Close menu',
			'list',
			'listitem, level 1, position 1, set size 4',
			'link, Overview 2',
			'button, Dashboard menu, not expanded, has popup dialog'
		]);
	});
});
