import { createRawSnippet, mount, unmount } from 'svelte';
import { page, userEvent } from 'vitest/browser';
import { afterEach, describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { Disc3, Globe, LayoutDashboard, NotebookPen } from '@lucide/svelte';
import type { ColorScheme } from '@localnetwork/ui/color-scheme.ts';
import { colors } from '#lib/mix/report.ts';
import { sampleReport } from '#lib/mix/sample.ts';
import Button from '@localnetwork/ui/Button.svelte';
import Card from '@localnetwork/ui/Card.svelte';
import CodeBlock from '@localnetwork/ui/CodeBlock.svelte';
import DateBlock from '@localnetwork/ui/DateBlock.svelte';
import Eyebrow from '@localnetwork/ui/Eyebrow.svelte';
import ModeSwitch from '@localnetwork/ui/ModeSwitch.svelte';
import Monogram from '@localnetwork/ui/Monogram.svelte';
import Section from '@localnetwork/ui/Section.svelte';
import SectionHeader from '@localnetwork/ui/SectionHeader.svelte';
import SidebarLayout from '@localnetwork/ui/SidebarLayout.svelte';
import SiteHeader from '@localnetwork/ui/SiteHeader.svelte';
import Tag from '@localnetwork/ui/Tag.svelte';
import TextField from '@localnetwork/ui/TextField.svelte';
import Waveform from './Waveform.svelte';

const text = (value: string) => createRawSnippet(() => ({ render: () => `<span>${value}</span>` }));

describe('Button', () => {
	it('is a button without an href', async () => {
		let clicks = 0;
		await render(Button, { children: text('Match DJs'), onclick: () => clicks++ });
		await page.getByRole('button', { name: 'Match DJs' }).click();
		expect(clicks).toBe(1);
	});

	it('is a link with an href', async () => {
		await render(Button, { href: '/djs', variant: 'secondary', size: 'lg', children: text('Find DJs') });
		await expect.element(page.getByRole('link', { name: 'Find DJs' })).toHaveAttribute('href', '/djs');
	});

	it('can be disabled', async () => {
		await render(Button, { disabled: true, children: text('Send inquiry') });
		await expect.element(page.getByRole('button', { name: 'Send inquiry' })).toBeDisabled();
	});
});

describe('Tag', () => {
	it('toggles as a filter', async () => {
		let pressed = $state(false);
		await render(Tag, {
			get pressed() {
				return pressed;
			},
			onclick: () => (pressed = !pressed),
			children: text('Club')
		});
		const chip = page.getByRole('button', { name: 'Club' });
		await expect.element(chip).toHaveAttribute('aria-pressed', 'false');
		await chip.click();
		await expect.element(chip).toHaveAttribute('aria-pressed', 'true');
	});

	it('links with an href and is plain text otherwise', async () => {
		await render(Tag, { href: '/djs?genres=disco', children: text('disco') });
		await expect.element(page.getByRole('link', { name: 'disco' })).toBeInTheDocument();
		await render(Tag, { variant: 'quiet', children: text('radio') });
		await expect.element(page.getByText('radio')).toBeInTheDocument();
		expect(page.getByRole('button').elements()).toHaveLength(0);
	});
});

describe('SectionHeader', () => {
	it('renders the title at the level asked for, with its eyebrow, lede and actions', async () => {
		await render(SectionHeader, {
			level: 1,
			size: 'display',
			align: 'center',
			eyebrow: 'Events',
			title: 'See who is playing',
			lede: 'Nights near you.',
			actions: createRawSnippet(() => ({ render: () => '<a href="/events">Browse events</a>' }))
		});
		await expect.element(page.getByRole('heading', { level: 1, name: 'See who is playing' })).toBeInTheDocument();
		await expect.element(page.getByText('Events')).toBeInTheDocument();
		await expect.element(page.getByText('Nights near you.')).toBeInTheDocument();
		await expect.element(page.getByRole('link', { name: 'Browse events' })).toBeInTheDocument();
	});

	it('defaults to a section heading', async () => {
		await render(SectionHeader, { title: 'Mixes', align: 'split', lede: 'Every transition.' });
		await expect.element(page.getByRole('heading', { level: 2, name: 'Mixes' })).toBeInTheDocument();
	});

	it('ends a page title in the block cursor', async () => {
		await render(SectionHeader, { level: 1, title: 'Find DJs' });
		await expect.element(page.getByRole('heading', { level: 1, name: 'Find DJs' })).toHaveClass('title-cursor');
	});

	it('leaves the cursor off a title that names one thing, a section heading and a hero', async () => {
		await render(SectionHeader, { level: 1, title: 'Neon Tide', cursor: false });
		await render(SectionHeader, { title: 'Mixes' });
		await render(SectionHeader, { level: 1, size: 'display', title: 'Find your DJ.' });

		for (const name of ['Neon Tide', 'Mixes', 'Find your DJ.']) {
			await expect.element(page.getByRole('heading', { name })).not.toHaveClass('title-cursor');
		}
	});
});

describe('Eyebrow', () => {
	it('shows its label', async () => {
		await render(Eyebrow, { tone: 'chorus', children: text('For promoters') });
		await expect.element(page.getByText('For promoters')).toBeInTheDocument();
	});
});

describe('Section', () => {
	it('is a region named by its heading', async () => {
		await render(Section, {
			labelledby: 'mix-title',
			tone: 'sunken',
			children: createRawSnippet(() => ({ render: () => '<h2 id="mix-title">Mixes</h2>' }))
		});
		await expect.element(page.getByRole('region', { name: 'Mixes' })).toBeInTheDocument();
	});
});

describe('Card', () => {
	it('is one link with an href', async () => {
		await render(Card, { href: '/@halflight.test', tone: 'outline', children: text('Halflight') });
		await expect.element(page.getByRole('link', { name: 'Halflight' })).toHaveAttribute('href', '/@halflight.test');
	});

	it('renders as the element asked for', async () => {
		await render(Card, { as: 'article', tone: 'well', padding: 'none', radius: 'lg', children: text('Planner') });
		await expect.element(page.getByRole('article')).toHaveTextContent('Planner');
	});
});

describe('TextField', () => {
	it('labels its input and binds the value', async () => {
		await render(TextField, { id: 'sound', label: 'Sound or name', hint: 'A genre or a name' });
		const input = page.getByRole('textbox', { name: 'Sound or name' });
		await userEvent.fill(input, 'disco');
		await expect.element(input).toHaveValue('disco');
		await expect.element(input).toHaveAccessibleDescription('A genre or a name');
		await expect.element(input).not.toHaveAttribute('aria-invalid');
	});

	it('marks an error and describes the input with it', async () => {
		await render(TextField, { id: 'budget', label: 'Budget', hint: 'In your currency', error: 'Enter an amount.' });
		const input = page.getByRole('textbox', { name: 'Budget' });
		await expect.element(input).toHaveAttribute('aria-invalid', 'true');
		await expect.element(input).toHaveAccessibleDescription('Enter an amount.');
		await expect.element(page.getByText('In your currency')).not.toBeInTheDocument();
	});
});

describe('CodeBlock', () => {
	it('captions a record, colors its keys and can be scrolled from the keyboard', async () => {
		// A line wider than the page, so the block overflows: only then does it take keyboard focus.
		await render(CodeBlock, {
			language: 'json',
			title: 'computer.localnetwork.dj.set',
			meta: 'public record',
			code: `{\n  "kind": "club",\n  "notes": "${'long '.repeat(400)}"\n}`
		});
		await expect
			.element(page.getByRole('figure', { name: 'computer.localnetwork.dj.set public record' }))
			.toBeInTheDocument();
		const key = page.getByText('"kind"');

		await expect.element(key).toHaveClass('text-accent');
		await expect
			.element(page.getByRole('region', { name: 'computer.localnetwork.dj.set' }))
			.toHaveAttribute('tabindex', '0');
	});

	it('marks a shell session, a region named "Code" without a title', async () => {
		await render(CodeBlock, {
			language: 'shell',
			framed: false,
			code: '$ locallibrary check\n✓ USB-A up to date\n! USB-B behind'
		});
		await expect.element(page.getByText('$')).toHaveClass('text-fg-subtle');
		await expect.element(page.getByText('✓')).toHaveClass('text-good');
		await expect.element(page.getByText('!')).toHaveClass('text-warning');
		expect(page.getByRole('figure').elements()).toHaveLength(0);
		await expect.element(page.getByRole('region', { name: 'Code', exact: true })).toBeInTheDocument();
	});

	it('shows plain text as it is', async () => {
		await render(CodeBlock, { code: 'locallibrary setup' });
		await expect.element(page.getByText('locallibrary setup')).toBeInTheDocument();
	});

	it('takes its label for a name when it has no title', async () => {
		await render(CodeBlock, { code: 'locallibrary setup', label: 'Step 4 command' });
		await expect.element(page.getByRole('region', { name: 'Step 4 command', exact: true })).toBeInTheDocument();
		expect(page.getByRole('region', { name: 'Code', exact: true }).elements()).toHaveLength(0);
	});
});

describe('DateBlock', () => {
	it('dashes a tentative date and drops its color, and keeps a settled one solid', async () => {
		const { rerender } = await render(DateBlock, { date: '2026-11-14', tentative: true });

		const block = page.getByText('14').element().closest('time');
		expect(block?.getAttribute('datetime')).toBe('2026-11-14');
		expect(block?.className).toContain('border-dashed');

		await rerender({ tentative: false });
		expect(block?.className).not.toContain('border-dashed');
	});

	it('reads the record date as a calendar page', async () => {
		const { container } = await render(DateBlock, { date: '2026-10-16', tone: 'aqua' });
		const time = container.querySelector('time');
		expect(time?.getAttribute('datetime')).toBe('2026-10-16');
		expect(time?.textContent?.replace(/\s+/g, ' ').trim()).toBe('Fri 16 Oct');
	});
});

describe('Monogram', () => {
	it('shows the initials in a color that reads', async () => {
		await render(Monogram, { name: 'Pirate Signal', size: 'xl' });
		await expect.element(page.getByText('PS')).toBeInTheDocument();
	});
});

describe('Waveform', () => {
	it('draws three bands, one path each, and a playhead', async () => {
		const { container } = await render(Waveform, {
			bands: sampleReport.waveform,
			playhead: 0.5,
			label: 'Sunday Warm-up'
		});

		await expect.element(page.getByRole('img', { name: 'Sunday Warm-up' })).toBeInTheDocument();
		expect(container.querySelectorAll('path')).toHaveLength(3);
		expect(container.querySelector('rect')?.getAttribute('x')).toBe(String(sampleReport.waveform.low.length / 2 - 0.3));
	});

	it('groups an overview by color and hides a decorative one', async () => {
		const { container } = await render(Waveform, {
			heights: [255, 0, 128, 64],
			colors: ['#ffffff', '#ffffff', colors.bands.mid, '#ffffff'],
			align: 'bottom'
		});

		expect(container.querySelectorAll('path')).toHaveLength(2);
		expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
		expect(container.querySelector('rect')).toBeNull();
	});

	it('falls back to the low band color for columns without one', async () => {
		const { container } = await render(Waveform, { heights: [200, 100] });
		expect(container.querySelectorAll('path')).toHaveLength(1);
	});
});

describe('SiteHeader', () => {
	const links = [
		{ href: '/djs', label: 'Find DJs', also: ['/match'] },
		{ href: '/shows', label: 'Shows' }
	];

	const signedOut = [
		{ href: '/for/djs', label: 'For DJs' },
		{ href: '/login', label: 'Sign in' }
	];

	const account = {
		handle: '@ada.test',
		name: 'ada',
		links: [
			{ href: '/dashboard/account', label: 'Account' },
			{ href: '/admin', label: 'Staff console', badge: 3 }
		],
		alert: '3 requests waiting',
		signOut: '/logout'
	};

	const wide = () => page.viewport(1280, 800);

	// Back to the size the other tests expect.
	afterEach(() => page.viewport(414, 896));

	it('folds the links and the actions into a menu on a phone, which Escape closes', async () => {
		await page.viewport(390, 800);
		await render(SiteHeader, { links, actions: signedOut, current: '/shows' });
		const toggle = page.getByRole('button', { name: 'Menu' });

		await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');
		await toggle.click();
		const menu = page.getByRole('navigation', { name: 'Menu' });

		await expect.element(menu.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
		await expect.element(menu.getByRole('link', { name: 'For DJs' })).toHaveAttribute('href', '/for/djs');
		await expect.element(menu.getByRole('link', { name: 'Shows' })).toHaveAttribute('aria-current', 'page');
		await userEvent.keyboard('{Escape}');
		await expect.element(menu).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Menu' })).toHaveFocus();
	});

	it("puts the account's items in the phone menu, and a dot on its button while something waits", async () => {
		await page.viewport(390, 800);
		await render(SiteHeader, { links, actions: [{ href: '/dashboard', label: 'Dashboard' }], account });
		await page.getByRole('button', { name: 'Menu, 3 requests waiting' }).click();
		const menu = page.getByRole('navigation', { name: 'Menu' });

		await expect.element(menu.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
		await expect
			.element(menu.getByRole('link', { name: 'Account @ada.test' }))
			.toHaveAttribute('href', '/dashboard/account');
		await expect.element(menu.getByRole('link', { name: 'Staff console 3' })).toHaveAttribute('href', '/admin');
		await expect.element(menu.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
	});

	it('ends the phone menu with the color switch, named, after Sign out, and it still picks', async () => {
		await page.viewport(390, 800);
		const picked: ColorScheme[] = [];
		const labels = { auto: 'Match system', dark: 'Dark', light: 'Light', green: 'Green' };

		// The real switch, as the layout's snippet renders it, so a pick goes through the menu's own markup.
		const modes = createRawSnippet(() => ({
			render: () => '<div></div>',
			setup: (target) => {
				const modeSwitch = mount(ModeSwitch, {
					target,
					props: { scheme: 'dark', label: 'Colors', labels, onpick: (scheme: ColorScheme) => picked.push(scheme) }
				});

				return () => void unmount(modeSwitch);
			}
		}));

		await render(SiteHeader, {
			links,
			actions: [{ href: '/dashboard', label: 'Dashboard' }],
			account,
			modes,
			modesLabel: 'Colors',
			open: true
		});
		const menu = page.getByRole('navigation', { name: 'Menu' });

		await expect.element(menu.getByText('Colors', { exact: true })).toBeVisible();
		// A screen reader hears "Colors" once, as the switch's name, not again from the row's visible label.
		await expect.element(menu.getByRole('radiogroup', { name: 'Colors' })).toBeVisible();

		const spoken = [...menu.element().querySelectorAll('*')].filter(
			(element) =>
				!element.closest('[aria-hidden="true"]') &&
				(element.getAttribute('aria-label') === 'Colors' ||
					[...element.childNodes].some(
						(node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim() === 'Colors'
					))
		);

		expect(spoken).toHaveLength(1);

		menu.getByRole('button', { name: 'Sign out' }).element().focus();
		await userEvent.tab();
		await expect.element(menu.getByRole('radio', { name: 'Dark' })).toHaveFocus();
		await menu.getByRole('radio', { name: 'Light' }).click();
		expect(picked).toEqual(['light']);
		await userEvent.keyboard('{Escape}');
		await expect.element(menu).not.toBeInTheDocument();
		await expect.element(page.getByRole('button', { name: 'Menu, 3 requests waiting' })).toHaveFocus();
	});

	it('marks a link current on its own pages and its other paths, and nothing else', async () => {
		await wide();
		const { rerender } = await render(SiteHeader, { links, actions: signedOut, current: '/match' });
		const nav = page.getByRole('navigation', { name: 'Main' });

		await expect.element(nav.getByRole('link', { name: 'Find DJs' })).toHaveAttribute('aria-current', 'page');
		await expect.element(nav.getByRole('link', { name: 'Shows' })).not.toHaveAttribute('aria-current');

		await rerender({ current: '/for/djs' });
		await expect.element(page.getByRole('link', { name: 'For DJs' })).toHaveAttribute('aria-current', 'page');
		await expect.element(nav.getByRole('link', { name: 'Find DJs' })).not.toHaveAttribute('aria-current');
	});

	it('marks only Dashboard current anywhere under it', async () => {
		await wide();
		await render(SiteHeader, {
			links,
			actions: [{ href: '/dashboard', label: 'Dashboard' }],
			account,
			current: '/dashboard/bookings'
		});

		await expect.element(page.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('aria-current', 'page');
		expect(document.querySelectorAll('[aria-current]')).toHaveLength(1);
	});

	it('opens the account menu from the keyboard, and Escape closes it and returns focus', async () => {
		await wide();
		await render(SiteHeader, { links, actions: [{ href: '/dashboard', label: 'Dashboard' }], account });
		const button = page.getByRole('button', { name: 'Account, @ada.test, 3 requests waiting' });

		await expect.element(button).toHaveAttribute('aria-expanded', 'false');
		button.element().focus();
		await userEvent.keyboard('{Enter}');
		await expect.element(button).toHaveAttribute('aria-expanded', 'true');
		await expect.element(page.getByText('@ada.test')).toBeVisible();
		await expect.element(page.getByRole('link', { name: 'Staff console 3' })).toHaveAttribute('href', '/admin');
		await expect.element(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
		expect(page.getByRole('button', { name: 'Sign out' }).element().closest('form')?.getAttribute('action')).toBe(
			'/logout'
		);

		await userEvent.tab();
		await expect.element(page.getByRole('link', { name: 'Account' })).toHaveFocus();
		await userEvent.tab();
		await expect.element(page.getByRole('link', { name: 'Staff console 3' })).toHaveFocus();
		await userEvent.keyboard('{Escape}');
		await expect.element(page.getByRole('button', { name: 'Sign out' })).not.toBeInTheDocument();
		await expect.element(button).toHaveFocus();
	});

	it('closes the account menu on a click outside it or tabbing past it', async () => {
		await wide();
		await render(SiteHeader, {
			links,
			actions: [{ href: '/dashboard', label: 'Dashboard' }],
			account: { ...account, links: [], alert: undefined }
		});
		const button = page.getByRole('button', { name: 'Account, @ada.test' });

		await button.click();
		await expect.element(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
		// A press that lands on nothing focusable, which moves no focus.
		document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
		await expect.element(button).toHaveAttribute('aria-expanded', 'false');

		await button.click();
		await userEvent.tab();
		await expect.element(page.getByRole('button', { name: 'Sign out' })).toHaveFocus();
		await userEvent.tab();
		await expect.element(button).toHaveAttribute('aria-expanded', 'false');
	});
});

describe('SidebarLayout', () => {
	const groups = [
		{
			items: [
				{ href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
				{ href: '/dashboard/planner', label: 'Planner', icon: NotebookPen, badge: 2 }
			]
		},
		{
			label: 'Parties',
			items: Promise.resolve([{ href: '/party/3kneon/neon-tide', label: 'Neon Tide', icon: Disc3 }])
		}
	];

	const footer = [{ href: '/', label: 'View site', icon: Globe, exact: true }];

	it('folds into a menu named for the current section on a phone, and closes once one is picked', async () => {
		await render(SidebarLayout, {
			label: 'Dashboard',
			title: 'Dashboard',
			groups,
			footer,
			current: '/dashboard/planner/shows/new',
			children: text('Page')
		});

		await expect.element(page.getByText('Page')).toBeInTheDocument();
		const toggle = page.getByRole('button', { name: 'Dashboard menu: Planner' });
		await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');

		await toggle.click();
		const nav = page.getByRole('navigation', { name: 'Dashboard' });
		await expect.element(nav.getByRole('link', { name: 'Planner 2' })).toHaveAttribute('aria-current', 'page');
		// An overview is current only on its own page.
		await expect.element(nav.getByRole('link', { name: 'Overview' })).not.toHaveAttribute('aria-current');
		await expect
			.element(nav.getByRole('list', { name: 'Parties' }).getByRole('link', { name: 'Neon Tide' }))
			.toHaveAttribute('href', '/party/3kneon/neon-tide');
		await expect.element(nav.getByRole('link', { name: 'View site' })).toHaveAttribute('href', '/');

		nav
			.getByRole('link', { name: 'View site' })
			.element()
			.addEventListener('click', (event) => event.preventDefault());
		await nav.getByRole('link', { name: 'View site' }).click();
		await expect.element(toggle).toHaveAttribute('aria-expanded', 'false');
	});

	it('names a page among the items that arrive later once they do', async () => {
		await render(SidebarLayout, {
			label: 'Dashboard',
			title: 'Dashboard',
			groups,
			current: '/party/3kneon/neon-tide/press-kits',
			children: text('Page')
		});

		await expect.element(page.getByRole('button', { name: 'Dashboard menu: Neon Tide' })).toBeInTheDocument();
	});

	it('shows placeholders while a group is on its way, then names the area when no item is current', async () => {
		await render(SidebarLayout, {
			label: 'Dashboard',
			title: 'Dashboard',
			groups: [{ label: 'Yours', items: new Promise<never>(() => {}) }],
			current: '/party/3kneon/neon-tide',
			children: text('Page')
		});

		await page.getByRole('button', { name: 'Dashboard menu: Dashboard' }).click();
		const yours = page.getByRole('list', { name: 'Yours' });
		await expect.element(yours).toHaveAttribute('aria-busy', 'true');
		await expect.element(yours.getByRole('listitem').nth(1)).toBeInTheDocument();
		await expect.element(yours.getByRole('link')).not.toBeInTheDocument();
	});

	it('leaves a placeholder list for a group with no label unnamed', async () => {
		await render(SidebarLayout, {
			label: 'Dashboard',
			title: 'Dashboard',
			groups: [{ items: new Promise<never>(() => {}) }],
			current: '/dashboard',
			children: text('Page')
		});

		await page.getByRole('button', { name: 'Dashboard menu: Dashboard' }).click();
		const waiting = page.getByRole('list');
		await expect.element(waiting).toHaveAttribute('aria-busy', 'true');
		await expect.element(waiting).not.toHaveAttribute('aria-labelledby');
	});

	it('forgets items from a lookup the groups moved on from before it came back', async () => {
		type Item = { href: string; label: string; icon: typeof Disc3 };

		let arrive: (items: Item[]) => void = () => {};

		const late = new Promise<Item[]>((resolve) => (arrive = resolve));

		const { rerender } = await render(SidebarLayout, {
			label: 'Dashboard',
			title: 'Dashboard',
			groups: [{ label: 'Yours', items: late }],
			current: '/party/3kneon/neon-tide',
			children: text('Page')
		});

		await rerender({ groups: [{ label: 'Yours', items: Promise.resolve([]) }] });
		arrive([{ href: '/party/3kneon/neon-tide', label: 'Neon Tide', icon: Disc3 }]);
		// A task later, every promise callback the arrival set off, and the redraw after them, has run.
		await new Promise((done) => setTimeout(done));

		await expect.element(page.getByRole('button', { name: 'Dashboard menu: Dashboard' })).toBeInTheDocument();
		expect(page.getByRole('button', { name: 'Dashboard menu: Neon Tide' }).elements()).toHaveLength(0);
	});

	const tabs = [
		{ href: '/dashboard', label: 'Home', icon: LayoutDashboard, exact: true, badge: 2 },
		{ href: '/dashboard/inbox', label: 'Inbox', icon: NotebookPen, dot: true }
	];

	const tabbed = {
		label: 'Dashboard',
		groups: [
			{ items: tabs },
			{ label: 'Yours', items: [{ href: '/party/3kneon/neon-tide', label: 'Neon Tide', monogram: 'Neon Tide' }] }
		],
		tabs,
		children: text('Page')
	};

	it('gives a phone named tabs in place of the menu button, and says when one has something waiting', async () => {
		await render(SidebarLayout, { ...tabbed, current: '/dashboard' });

		const bar = page.getByRole('navigation', { name: 'Dashboard tabs' });
		await expect.element(bar.getByRole('link', { name: 'Home 2' })).toHaveAttribute('aria-current', 'page');
		await expect.element(bar.getByRole('link', { name: 'Inbox Unread' })).not.toHaveAttribute('aria-current');
		await expect.element(page.getByRole('button', { name: /^Dashboard menu:/ })).not.toBeInTheDocument();
	});

	it('leaves the bar out, and the menu button in, for an area that passes no tabs', async () => {
		await render(SidebarLayout, { label: 'Staff', title: 'Admin', groups, current: '/admin', children: text('Page') });

		await expect.element(page.getByRole('button', { name: 'Admin menu: Admin' })).toBeInTheDocument();
		await expect.element(page.getByRole('navigation', { name: 'Staff tabs' })).not.toBeInTheDocument();
	});

	it('opens everything else in a sheet from the last tab, which closes on a pick, on Escape and on the backdrop', async () => {
		await render(SidebarLayout, { ...tabbed, current: '/party/3kneon/neon-tide' });

		const sheet = page.getByRole('dialog', { name: 'Dashboard menu' });
		const open = page.getByRole('button', { name: 'Dashboard menu' });
		await expect.element(sheet).not.toBeInTheDocument();

		await open.click();
		await expect.element(sheet.getByRole('link', { name: 'Neon Tide' })).toHaveAttribute('aria-current', 'page');

		await userEvent.keyboard('{Escape}');
		await expect.element(sheet).not.toBeInTheDocument();

		await open.click();
		// A click on the dialog itself is one outside its panel.
		sheet.element().dispatchEvent(new MouseEvent('click', { bubbles: true }));
		await expect.element(sheet).not.toBeInTheDocument();

		await open.click();
		await page.getByRole('button', { name: 'Close menu' }).click();
		await expect.element(sheet).not.toBeInTheDocument();

		await open.click();
		sheet
			.getByRole('link', { name: 'Neon Tide' })
			.element()
			.addEventListener('click', (event) => event.preventDefault());
		await sheet.getByRole('link', { name: 'Neon Tide' }).click();
		await expect.element(sheet).not.toBeInTheDocument();
	});

	it("keeps the sheet's list names apart from the sidebar's", async () => {
		await render(SidebarLayout, { ...tabbed, current: '/dashboard', open: true });

		const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
		expect(new Set(ids).size).toBe(ids.length);
		await expect.element(page.getByRole('dialog').getByRole('list', { name: 'Yours' })).toBeInTheDocument();
	});

	it('runs a continuing group straight on from the one before, with no placeholders while it waits', async () => {
		await render(SidebarLayout, {
			label: 'Dashboard',
			groups: [{ items: tabs }, { continues: true, items: new Promise<never>(() => {}) }],
			tabs,
			current: '/dashboard',
			open: true,
			children: text('Page')
		});

		const sheet = page.getByRole('dialog', { name: 'Dashboard menu' });
		await expect.element(sheet.getByRole('link', { name: 'Home 2' })).toBeInTheDocument();
		expect(sheet.getByRole('list').elements()).toHaveLength(1);
	});
});
