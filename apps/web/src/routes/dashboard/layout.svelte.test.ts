import { createRawSnippet } from 'svelte';
import { page } from 'vitest/browser';
import { expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-svelte';
import { flagsOff } from '#lib/testing/flags.ts';
import type { ProjectView, Viewer } from '#lib/types.ts';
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

// SAFETY: the sidebar reads only a project's slug and name.
const neon = {
	uri: 'at://did:plc:root/computer.localnetwork.project/2',
	slug: 'neon-tide',
	profile: { name: 'Neon Tide' }
} as ProjectView;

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
			projects: Promise.resolve([neon]),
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
	await expect
		.element(yours.getByRole('link', { name: 'You', exact: true }))
		.toHaveAttribute('href', '/dashboard/profile');
	await expect
		.element(yours.getByRole('link', { name: 'Neon Tide' }))
		.toHaveAttribute('href', '/dashboard/projects/neon-tide');
	await expect
		.element(yours.getByRole('link', { name: 'List a project' }))
		.toHaveAttribute('href', '/dashboard/projects/new');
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
			projects: Promise.resolve([]),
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
			projects: Promise.resolve([]),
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
			projects: Promise.resolve([]),
			sections: Promise.resolve(null)
		},
		children
	});

	await expect.element(page.getByRole('link', { name: 'Overview 2' }).first()).toHaveAttribute('href', '/dashboard');
});

it('still offers to list a project when the directory is offline', async () => {
	await render(Layout, {
		params: {},
		data: {
			viewer: viewer(false),
			pendingRequests: 0,
			unread: 0,
			waiting: 0,
			needs: [],
			access: Promise.resolve([]),
			projects: Promise.resolve(null),
			sections: Promise.resolve(null)
		},
		children
	});
	const nav = await menu();

	const yours = nav.getByRole('list', { name: 'Yours' });
	await expect.element(yours.getByRole('link', { name: 'List a project' })).toBeInTheDocument();
	expect(yours.getByRole('link').elements()).toHaveLength(2);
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
				projects: Promise.resolve([]),
				sections: Promise.resolve(null)
			},
			children
		});

		return (await menu()).getByRole('list', { name: 'Yours' });
	};

	await expect
		.element((await open(true)).getByRole('link', { name: 'Start a party' }))
		.toHaveAttribute('href', '/party/new');
	await expect.element((await open(false)).getByRole('link', { name: 'Start a party' })).not.toBeInTheDocument();
});

it('shows a DJ their press kits and projects and a promoter their Promoter section, by the sections their profile has on', async () => {
	const open = async (sections: { performer: boolean; promoter: boolean }, projects: ProjectView[] = []) => {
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
				projects: Promise.resolve(projects),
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
	await expect.element(nav.getByRole('link', { name: 'List a project' })).not.toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Press kits' })).not.toBeInTheDocument();

	nav = await open({ performer: true, promoter: false });
	await expect.element(nav.getByRole('link', { name: 'Press kits' })).toHaveAttribute('href', '/dashboard/press-kits');
	await expect.element(nav.getByRole('link', { name: 'List a project' })).toBeInTheDocument();
	await expect.element(nav.getByRole('list', { name: 'Promoter' })).not.toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Book DJs' })).not.toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Planner' })).not.toBeInTheDocument();

	// Projects someone manages stay, whatever their profile says.
	nav = await open({ performer: false, promoter: false }, [neon]);
	await expect.element(nav.getByRole('link', { name: 'Neon Tide' })).toBeInTheDocument();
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
			projects: Promise.resolve([]),
			sections: Promise.resolve(null)
		},
		children
	});
	const nav = await menu();

	await expect.element(nav.getByRole('link', { name: 'Bookings', exact: true })).toBeInTheDocument();
	await expect.element(nav.getByRole('link', { name: 'Calendar', exact: true })).not.toBeInTheDocument();
});
