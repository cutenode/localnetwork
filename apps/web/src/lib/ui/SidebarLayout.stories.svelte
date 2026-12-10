<script module lang="ts">
	import { defineMeta } from '@storybook/addon-svelte-csf';
	import { Activity, CalendarPlus, ClipboardCheck, ClipboardList, Disc3, Globe, History, House, Inbox, LayoutDashboard, NotebookPen, Plus, ScrollText, ShieldCheck } from '@lucide/svelte';
	import WithSiteHeader from '#lib/testing/WithSiteHeader.svelte';
	import { phone } from '#lib/testing/viewports.ts';
	import SidebarLayout, { type SidebarGroup } from './SidebarLayout.svelte';

	const { Story } = defineMeta({ title: 'Primitives/Sidebar layout', component: SidebarLayout, tags: ['autodocs'], parameters: { layout: 'fullscreen' } });

	const parties = [
		{ href: '/party/3kneon/neon-tide', label: 'Neon Tide', icon: Disc3 },
		{ href: '/party/3khalf/halflight', label: 'Halflight', icon: Disc3 }
	];

	const dashboard = (managed: SidebarGroup['items']): SidebarGroup[] => [
		{
			items: [
				{ href: '/dashboard', label: 'Overview', icon: LayoutDashboard, exact: true },
				{ href: '/dashboard/bookings', label: 'Bookings', icon: CalendarPlus },
				{ href: '/dashboard/planner', label: 'Planner', icon: NotebookPen },
				{ href: '/dashboard/account/requests', label: 'Review requests', icon: ClipboardList },
				{ href: '/dashboard/account/activity', label: 'Activity', icon: History }
			]
		},
		{ label: 'Yours', items: managed }
	];

	const listed = [...parties, { href: '/party/new', label: 'Start a party', icon: Plus }];

	const footer = [
		{ href: '/admin', label: 'Staff console', icon: ShieldCheck, badge: 3 },
		{ href: '/', label: 'View site', icon: Globe, exact: true }
	];

	const staff: SidebarGroup[] = [
		{
			items: [
				{ href: '/admin', label: 'Overview', icon: LayoutDashboard, exact: true },
				{ href: '/admin/requests', label: 'Review requests', icon: ClipboardCheck, badge: 3 },
				{ href: '/admin/audit', label: 'Audit log', icon: ScrollText },
				{ href: '/admin/system', label: 'System', icon: Activity }
			]
		}
	];

	const main = [
		{ href: '/dashboard', label: 'Overview', icon: House, exact: true },
		{ href: '/dashboard/inbox', label: 'Inbox', icon: Inbox, dot: true },
		{ href: '/dashboard/bookings', label: 'Bookings', icon: CalendarPlus }
	];

	const yours = (items: SidebarGroup['items']): SidebarGroup[] => [{ items: main }, { continues: true, items: [{ href: '/dashboard/planner', label: 'Planner', icon: NotebookPen }] }, { label: 'Yours', items }];

	const own = [
		{ href: '/dashboard/profile', label: 'You', monogram: 'neon.test' },
		{ href: '/party/3kneon/neon-tide', label: 'Neon Tide', monogram: 'Neon Tide' },
		{ href: '/party/new', label: 'Start a party', icon: Plus, exact: true }
	];
</script>

{#snippet content()}
	<div class="flex flex-col gap-4">
		<h1 class="text-title">Neon Tide</h1>
		<p class="text-muted">The page sits here, beside the sidebar.</p>
		<div class="h-60 rounded-xl border border-line bg-card"></div>
	</div>
{/snippet}

<Story name="Dashboard" asChild>
	<WithSiteHeader><SidebarLayout label="Dashboard" title="Dashboard" groups={dashboard(listed)} {footer} current="/party/3kneon/neon-tide">{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="Dashboard, parties loading" asChild>
	<WithSiteHeader><SidebarLayout label="Dashboard" title="Dashboard" groups={dashboard(new Promise(() => {}))} footer={footer.slice(1)} current="/dashboard">{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="Staff console" asChild>
	<WithSiteHeader><SidebarLayout label="Staff" title="Admin" groups={staff} current="/admin/requests">{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="Phone" asChild globals={phone}>
	<WithSiteHeader><SidebarLayout label="Dashboard" title="Dashboard" groups={dashboard(listed)} {footer} current="/dashboard/bookings">{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="Phone, menu open" asChild globals={phone}>
	<WithSiteHeader><SidebarLayout label="Dashboard" title="Dashboard" groups={dashboard(listed)} {footer} current="/dashboard/bookings" open>{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="With tabs" asChild>
	<WithSiteHeader><SidebarLayout label="Dashboard" groups={yours(own)} tabs={main} current="/dashboard">{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="With tabs, yours loading" asChild>
	<WithSiteHeader><SidebarLayout label="Dashboard" groups={yours(new Promise(() => {}))} tabs={main} current="/dashboard">{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="Phone, tabs" asChild globals={phone}>
	<WithSiteHeader><SidebarLayout label="Dashboard" groups={yours(own)} tabs={main} current="/dashboard/bookings">{@render content()}</SidebarLayout></WithSiteHeader>
</Story>

<Story name="Phone, tabs, sheet open" asChild globals={phone}>
	<WithSiteHeader><SidebarLayout label="Dashboard" groups={yours(own)} tabs={main} current="/party/3kneon/neon-tide" open>{@render content()}</SidebarLayout></WithSiteHeader>
</Story>
