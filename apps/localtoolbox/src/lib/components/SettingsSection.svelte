<!--
  One section of the settings sheet: a card whose title folds it away.

  The sheet runs to a few screens, so each section can be shut. Shut is a
  place rather than a setting, kept for the session under the sheet's own
  name as the import drawer is (view.svelte.ts), so a section folded away
  stays that way when the popup comes back.
-->
<script lang="ts">
  import ChevronRight from '@lucide/svelte/icons/chevron-right';
  import type { Snippet } from 'svelte';
  import * as Collapsible from '$lib/components/ui/collapsible/index.ts';
  import { remembered } from '$lib/view.svelte.ts';

  interface Props {
    /** The heading, and the button that folds the section. */
    title: string;
    /** Classes for the section's body; StateTransfer.svelte spaces its own a little wider. */
    class?: string;
    children: Snippet;
  }

  let { title, class: className = 'flex flex-col gap-2', children }: Props = $props();

  // One value per section rather than one list for all of them: each section
  // holds its own, and two copies of a shared list would write over each other.
  const shut = $derived(remembered('settings', `shut:${title}`, false));
</script>

<Collapsible.Root open={!shut.value} onOpenChange={(open) => (shut.value = !open)}>
  {#snippet child({ props })}
    <section {...props} class="flex flex-col gap-2 rounded-lg border border-line bg-card p-3">
      <h3 class="m-0">
        <Collapsible.Trigger
          class="section-title -m-1 flex w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md p-1 text-left transition-colors hover:text-fg"
        >
          <span class="min-w-0 flex-1">{title}</span>
          <ChevronRight
            class="size-3.5 shrink-0 transition-transform duration-150 {shut.value ? '' : 'rotate-90'}"
          />
        </Collapsible.Trigger>
      </h3>

      <Collapsible.Content class={className}>
        {@render children()}
      </Collapsible.Content>
    </section>
  {/snippet}
</Collapsible.Root>
