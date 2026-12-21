import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import {
	ACCESS_PRESETS,
	type EpkConflictView,
	type EpkDashboard,
	type EpkDraftView,
	epkFormDefaults,
	kitLinks
} from '#lib/epk.ts';
import { stubFormAction } from '#lib/testing/form-action.ts';
import { kitRequest, neonKit } from '#lib/testing/press-kits.ts';
import DraftStatus from './DraftStatus.svelte';
import EpkConflicts from './EpkConflicts.svelte';
import EpkEditor from './EpkEditor.svelte';
import EpkKitList from './EpkKitList.svelte';
import KitAccess from './KitAccess.svelte';

afterEach(() => vi.unstubAllGlobals());

const ROOT = 'did:plc:root';

const me = { did: 'did:plc:neon', handle: 'neon.test' };

const co = { did: 'did:plc:remy', handle: 'remy.test' };

const draft = (rkey: string, author: typeof me, status: EpkDraftView['status'], title?: string): EpkDraftView => ({
	uri: `at:space/${ROOT}/computer.localnetwork.space.backstage/3p/${author.did}/computer.localnetwork.epk.draft/${rkey}`,
	rkey,
	author,
	repo: author.did,
	base: null,
	changes: title ? { title } : {},
	previous: {},
	fields: [],
	status,
	createdAt: '2026-10-21T10:00:00Z',
	updatedAt: '2026-10-22T18:30:00Z'
});

const dashboard: EpkDashboard = {
	kits: [
		{
			epk: {
				uri: `at://${ROOT}/computer.localnetwork.epk/3kclubs`,
				did: ROOT,
				rkey: '3kclubs',
				cid: 'bafyclubs',
				space: `at:space/${ROOT}/computer.localnetwork.space.epk/3kclubs`,
				record: {
					performer: 'at://did:plc:neon/computer.localnetwork.profile/self',
					title: 'Clubs',
					access: ACCESS_PRESETS[3].access,
					createdAt: '2026-10-01T00:00:00Z'
				}
			},
			drafts: [draft('3kclubs', co, 'behind')]
		}
	],
	drafts: [draft('3knew', me, 'new', 'Weddings'), draft('3kgone', co, 'deleted', 'Bars')]
};

const list = { links: kitLinks('/@neon.test'), viewerDid: me.did };

describe('DraftStatus', () => {
	it('names where a draft stands', async () => {
		await render(DraftStatus, { status: 'behind' });

		await expect.element(page.getByText('Behind')).toBeVisible();
	});
});

describe('EpkKitList', () => {
	it("shows each manager's draft and its status, and opens only the viewer's unpublished ones", async () => {
		await render(EpkKitList, { ...list, dashboard: Promise.resolve(dashboard) });

		await expect.element(page.getByText('Behind')).toBeVisible();
		await expect.element(page.getByText(/@remy\.test's draft/).first()).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: 'Edit Clubs' }))
			.toHaveAttribute('href', '/@neon.test/press-kits/3kclubs?edit');
		await expect
			.element(page.getByRole('link', { name: 'Continue draft of Weddings' }))
			.toHaveAttribute('href', '/@neon.test/press-kits/3knew?edit');
		await expect.element(page.getByText('Deleted')).toBeVisible();
		await expect.element(page.getByRole('link', { name: /Continue draft of Bars/ })).not.toBeInTheDocument();
	});

	it('offers a first press kit when there are none', async () => {
		await render(EpkKitList, { ...list, dashboard: Promise.resolve({ kits: [], drafts: [] }) });

		await expect
			.element(page.getByRole('link', { name: 'New press kit' }))
			.toHaveAttribute('href', '/@neon.test/press-kits/new');
	});

	it('says so when the press kits could not be read', async () => {
		const failed = Promise.reject<EpkDashboard>(new Error('down'));
		failed.catch(() => {});
		await render(EpkKitList, { ...list, dashboard: failed });

		await expect.element(page.getByText(/load the press kits/)).toHaveAttribute('role', 'alert');
	});

	it('shows a press kit with its own access rules and no drafts on its own', async () => {
		const [{ epk }] = dashboard.kits;

		const custom = {
			...epk,
			record: {
				...epk.record,
				headline: 'Late rooms only',
				access: { bookedWith: 'auto', following: 'none', promoters: 'review', anyone: 'none' } as const,
				updatedAt: '2026-10-20T12:00:00Z'
			}
		};

		await render(EpkKitList, {
			...list,
			dashboard: Promise.resolve({ kits: [{ epk: custom, drafts: [] }], drafts: [] })
		});

		await expect.element(page.getByText('Late rooms only')).toBeVisible();
		await expect.element(page.getByText(/Custom access · Updated Oct 20, 2026/)).toBeVisible();
		await expect.element(page.getByRole('list', { name: 'Open drafts' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('heading', { name: 'Not published' })).not.toBeInTheDocument();
	});

	it('lists drafts on their own when nothing is published, naming an untitled one', async () => {
		await render(EpkKitList, {
			...list,
			dashboard: Promise.resolve({ kits: [], drafts: [draft('3kblank', me, 'new')] })
		});

		await expect.element(page.getByRole('heading', { name: 'Not published' })).toBeVisible();
		await expect
			.element(page.getByRole('link', { name: 'Continue draft of Untitled press kit' }))
			.toHaveAttribute('href', '/@neon.test/press-kits/3kblank?edit');
		await expect.element(page.getByRole('link', { name: 'New press kit' })).not.toBeInTheDocument();
	});
});

const conflicts: EpkConflictView[] = [
	{ field: 'headline', label: 'Headline', published: 'Big rooms', previous: 'Late rooms', draft: 'Small rooms' },
	{ field: 'content.techRider', label: 'Tech rider', published: '3x CDJ', previous: '2x CDJ', draft: 'Xone:96' }
];

describe('EpkConflicts', () => {
	it('shows each field three ways, and lets the manager pick which of theirs to publish', async () => {
		const { container } = await render(EpkConflicts, { conflicts });

		for (const value of ['Big rooms', 'Late rooms', 'Small rooms', '3x CDJ', '2x CDJ', 'Xone:96'])
			await expect.element(page.getByText(value, { exact: true })).toBeVisible();

		const boxes = page.getByRole('checkbox', { name: 'Publish mine' });
		await expect.element(boxes.nth(0)).toHaveAttribute('value', 'headline');
		await expect.element(boxes.nth(1)).toHaveAttribute('value', 'content.techRider');
		const listed = [...container.querySelectorAll<HTMLInputElement>('input[type="hidden"][name="conflict"]')];
		expect(listed.map((input) => input.value)).toEqual(['headline', 'content.techRider']);
	});

	it("posts to its page's resolve action, after what the page's query keeps", async () => {
		const { container, rerender } = await render(EpkConflicts, { conflicts });
		const action = () => container.querySelector('form')?.getAttribute('action');

		expect(action()).toBe('?/resolve');
		await rerender({ conflicts, query: 'edit&' });
		expect(action()).toBe('?edit&/resolve');
	});

	it('sends the picked fields, holding the button while it publishes', async () => {
		const action = stubFormAction();
		await render(EpkConflicts, { conflicts });

		await userEvent.click(page.getByRole('checkbox', { name: 'Publish mine' }).nth(1));
		await userEvent.click(page.getByRole('button', { name: 'Publish' }));

		await expect.element(page.getByRole('button', { name: 'Publishing…' })).toBeDisabled();
		await expect.poll(() => action.sent.length).toBe(1);
		expect(action.sent[0].getAll('overwrite')).toEqual(['content.techRider']);
		action.answer();
		await expect.element(page.getByRole('button', { name: 'Publish' })).toBeEnabled();
		await expect.element(page.getByRole('checkbox', { name: 'Publish mine' }).nth(1)).toBeChecked();
	});
});

describe('EpkEditor', () => {
	const editor = { name: 'Neon Tide', values: epkFormDefaults, photoBase: null, editHref: '/@me?edit' };

	it('says the draft is behind and who else has one open, with publish, save and discard', async () => {
		await render(EpkEditor, {
			...editor,
			draft: { status: 'behind', updatedAt: '2026-10-22T18:30:00Z' },
			others: [{ author: co, updatedAt: '2026-10-23T09:15:00Z' }],
			published: true
		});

		await expect.element(page.getByText(/published again after you started/)).toBeVisible();
		await expect.element(page.getByText(/@remy\.test has a draft of this press kit open/)).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Publish' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Discard draft' })).toBeVisible();
	});

	it('only saves or discards a draft whose press kit was deleted', async () => {
		await render(EpkEditor, {
			...editor,
			draft: { status: 'deleted', updatedAt: '2026-10-22T18:30:00Z' },
			others: [],
			published: false
		});

		await expect.element(page.getByText(/was deleted after you started/)).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Save draft' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Discard draft' })).toBeVisible();
	});

	it('has nothing to discard without a draft', async () => {
		await render(EpkEditor, { ...editor, draft: null, others: [], published: false });

		await expect.element(page.getByRole('button', { name: 'Publish' })).toBeVisible();
		await expect.element(page.getByRole('button', { name: 'Discard draft' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: /Delete/ })).not.toBeInTheDocument();
	});

	it('saves a draft when Enter is pressed in a field, and leaves publishing to a click', async () => {
		const action = stubFormAction();
		await render(EpkEditor, {
			...editor,
			values: { ...editor.values, title: 'Clubs' },
			draft: { status: 'current', updatedAt: '2026-10-22T18:30:00Z' },
			others: [],
			published: true
		});

		await page.getByRole('textbox', { name: 'Headline' }).click();
		await userEvent.keyboard('{Enter}');

		await expect.poll(() => action.urls.length).toBe(1);
		expect(action.urls[0]).toContain('?/save');
	});

	it('asks before deleting a published press kit, and can keep it', async () => {
		await render(EpkEditor, { ...editor, draft: null, others: [], published: true });

		await userEvent.click(page.getByRole('button', { name: 'Delete…' }));
		await expect.element(page.getByText("This deletes it and everyone's access.")).toBeVisible();
		expect(
			page.getByRole('button', { name: 'Delete press kit' }).element().closest('form')?.getAttribute('action')
		).toBe('?/delete');

		await userEvent.click(page.getByRole('button', { name: 'Keep it' }));
		await expect.element(page.getByRole('button', { name: 'Delete press kit' })).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Delete…' })).toBeVisible();
	});

	it("shows a current draft and another manager's without a warning, and the fields to settle", async () => {
		await render(EpkEditor, {
			...editor,
			draft: { status: 'current', updatedAt: '2026-10-22T18:30:00Z' },
			others: [{ author: co, updatedAt: '2026-10-23T09:15:00Z' }],
			published: true,
			conflicts
		});

		await expect.element(page.getByText('Up to date')).toBeVisible();
		await expect.element(page.getByText(/after you started/)).not.toBeInTheDocument();
		await expect.element(page.getByRole('heading', { name: 'Someone published changes first' })).toBeVisible();
	});
});

describe('KitAccess', () => {
	it('dates a declined request by when it was asked, when nothing says when it was declined', async () => {
		await render(KitAccess, {
			epk: neonKit('3kclubs', 'Clubs'),
			name: 'Neon Tide',
			editHref: '/@neon.test/press-kits/3kclubs?edit',
			requests: [kitRequest('3kclubs', co, { status: 'declined', decidedAt: null })],
			grants: []
		});

		await expect
			.element(page.getByRole('region', { name: 'Declined' }).getByRole('listitem'))
			.toHaveTextContent('@remy.test · Oct 25, 2026');
	});
});
