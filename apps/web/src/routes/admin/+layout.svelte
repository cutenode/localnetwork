<script lang="ts">
	import { page } from '$app/state';
	import { Activity, BadgeCheck, ClipboardCheck, LayoutDashboard, MapPin, ScrollText, ShieldCheck, Tags, ToggleRight, UsersRound } from '@lucide/svelte';
	import SidebarLayout from '@localnetwork/ui/SidebarLayout.svelte';
	import type { LayoutProps } from './$types';

	let { children, data }: LayoutProps = $props();

	const groups = $derived([
		{
			items: [
				{ href: '/admin', label: 'Overview', icon: LayoutDashboard, exact: true },
				{ href: '/admin/requests', label: 'Review requests', icon: ClipboardCheck, badge: data.pendingRequests },
				{ href: '/admin/spaces', label: 'Spaces', icon: UsersRound },
				{ href: '/admin/venues/places', label: 'Venue places', icon: MapPin },
				{ href: '/admin/audit', label: 'Audit log', icon: ScrollText },
				...(data.permissions?.includes('flags') ? [{ href: '/admin/flags', label: 'Flags', icon: ToggleRight, exact: true }] : []),
				...(data.permissions?.includes('flagGroups') ? [{ href: '/admin/flags/groups', label: 'Flag groups', icon: Tags }] : []),
				...(data.viewer?.isAdmin
					? [
							{ href: '/admin/staff', label: 'Staff', icon: ShieldCheck },
							{ href: '/admin/verifications', label: 'Verifications', icon: BadgeCheck },
							{ href: '/admin/system', label: 'System', icon: Activity }
						]
					: [])
			]
		}
	]);
</script>

<SidebarLayout label="Staff" title={data.viewer?.isAdmin ? 'Admin' : 'Moderator'} {groups} current={page.url.pathname}>{@render children()}</SidebarLayout>
