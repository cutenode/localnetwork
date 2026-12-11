# Profile

| Links to | When | On main | Source |
| --- | --- | --- | --- |
| Acts they play in | they're a member of a listed act and not hidden | new page | |
| Parties they host and venues they work with | they have one | new page | |
| Their sets | they published sets | on main | each set's name [lib/components/DjSets.svelte](../../apps/web/src/lib/components/DjSets.svelte) |
| Their mixes | they have mixes | missing | no `tracklistHref` on profile mixes [routes/@\[handle\]/+page.svelte:70](https://github.com/cutenode/localnetwork/blob/fe5cadefac6a3ab54ab995e1e4786b1fd93fc598/apps/web/src/routes/%40%5Bhandle%5D/%2Bpage.svelte#L70) |
| Events they're on the lineup for | they have credits | new page | no shows section on profiles |
| Events they went to ("Went to") | they didn't turn it off | new page | |
| Their press kits | they're a DJ with press kits | on main | the Press kits tab [lib/profile-tabs/PressKits.svelte](../../apps/web/src/lib/profile-tabs/PressKits.svelte) |
| Artists in their sets | they published sets | on main | [lib/components/DjSets.svelte:125](https://github.com/cutenode/localnetwork/blob/fe5cadefac6a3ab54ab995e1e4786b1fd93fc598/apps/web/src/lib/components/DjSets.svelte#L125) |
| Tracks in their sets | the tracks flag is on | new page | |
| Followers and Following | always | new page | |
| Send an inquiry | they're a listed DJ | on main | signed in only, not on their own page [routes/@\[handle\]/+page.svelte](../../apps/web/src/routes/%40%5Bhandle%5D/%2Bpage.svelte) |
| locallibrary | they're a DJ | missing | only once they've published stats, under How they play [lib/components/DjStats.svelte](../../apps/web/src/lib/components/DjStats.svelte) |
