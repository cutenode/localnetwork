# Set and mix

A mix is a set's page with the player. Until then, a mix with a tracklist has its tracklist page under its performer, which links back to them and to the set it records.

| Links to | When | On main | Source |
| --- | --- | --- | --- |
| Credited performers | always | new page | back to the performer from a mix's tracklist page [lib/components/mix/MixPage.svelte](../../apps/web/src/lib/components/mix/MixPage.svelte) |
| The set itself, from a mix | the mix links a set | new page | "Set:" [lib/components/LinkedSet.svelte](../../apps/web/src/lib/components/LinkedSet.svelte) |
| The show and event it was played at | it was played at an event | new page | |
| Each tracklist row's artist | the row names one | new page | on the tracklist page [lib/components/mix/MixTracklist.svelte](../../apps/web/src/lib/components/mix/MixTracklist.svelte) |
| Each tracklist row's track | the tracks flag is on | new page | |
| Press kits | the performer has press kits | missing | |
