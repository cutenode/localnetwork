<script lang="ts">
	import { page } from '$app/state';
	import { CalendarDays, CalendarPlus, CircleUser, FileText, Inbox, Headphones, House, NotebookPen, Palette, Plus, ShieldCheck } from '@lucide/svelte';
	import { accountLabel } from '#lib/format.ts';
	import { resolved } from '#lib/resolved.svelte.ts';
	import SidebarLayout, { type SidebarItem } from '@localnetwork/ui/SidebarLayout.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	const access = resolved(() => data.access, []);

	const main = $derived([
		{ href: '/dashboard', label: 'Overview', icon: House, exact: true, badge: data.waiting + access.value.length },
		{ href: '/dashboard/inbox', label: 'Inbox', icon: Inbox, dot: data.unread > 0 },
		{ href: '/dashboard/bookings', label: 'Bookings', icon: CalendarPlus },
		...(data.flags?.dashboardCalendar ? [{ href: '/dashboard/calendar', label: 'Calendar', icon: CalendarDays }] : [])
	]);

	const sections = resolved(() => data.sections, undefined);

	const stillComing = new Promise<SidebarItem[]>(() => {});

	const planner = { href: '/dashboard/planner', label: 'Planner', icon: NotebookPen };

	// The profile's sections decide what's here: a DJ's press kits, and a promoter's own section. Until there's a
	// profile, or while the directory can't say, the planner shows anyway.
	const unsure = $derived(sections.value ? [] : [planner]);

	const promoter = $derived(sections.value?.promoter ? [{ href: '/dashboard/promoter', label: 'Book DJs', icon: Headphones }, planner] : []);

	const yours = $derived([
		{ href: '/@me', label: 'You', monogram: accountLabel(data.viewer) },
		...(sections.value?.performer ? [{ href: '/dashboard/press-kits', label: 'Press kits', icon: FileText }] : []),
		...(data.flags?.themeEditor ? [{ href: '/dashboard/look', label: 'Look', icon: Palette }] : []),
		// Party pages ship dark behind spacePages, as /party/new does.
		...(data.flags?.spacePages ? [{ href: '/party/new', label: 'Start a party', icon: Plus, exact: true }] : [])
	]);

	const isKnown = $derived(sections.value !== undefined);

	// The Promoter section shows no placeholders while it's looked up, since most people won't have one.
	const groups = $derived([
		{ items: main },
		{ continues: true, items: isKnown ? unsure : stillComing },
		{ label: 'Promoter', continues: !isKnown, items: isKnown ? promoter : stillComing },
		{ label: 'Yours', items: isKnown ? yours : stillComing }
	]);

	const footer = $derived([
		{ href: '/dashboard/account', label: 'Account', icon: CircleUser },
		...(data.viewer?.isStaff ? [{ href: '/admin', label: 'Staff console', icon: ShieldCheck, badge: data.pendingRequests }] : [])
	]);
</script>

<SidebarLayout label="Dashboard" {groups} {footer} tabs={main} current={page.url.pathname}>{@render children()}</SidebarLayout>
