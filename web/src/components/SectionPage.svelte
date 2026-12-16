<script lang="ts">
  import type { Snippet } from "svelte";
  import { resolve } from "$app/paths";

  let {
    section,
    title,
    testid,
    actions,
    children,
  }: {
    section: "Account" | "Preferences" | "Administration";
    title: string;
    testid: string;
    actions?: Snippet;
    children: Snippet;
  } = $props();
</script>

<div
  class="flex-1 min-h-0 w-full bg-base-100 overflow-y-auto [scrollbar-gutter:stable]"
>
  <div
    class="max-w-4xl mx-auto px-4 sm:px-6 py-10 space-y-6"
    data-testid={testid}
  >
    <header class="space-y-2">
      <div class="font-mono text-label text-muted">
        {#if section === "Administration" && title !== "Admin area"}
          <a class="link link-hover" href={resolve("/admin")}>{section}</a>
        {:else}
          {section}
        {/if}
      </div>
      <div class="flex flex-wrap items-center justify-between gap-4">
        <h1 class="text-2xl font-semibold text-base-content">{title}</h1>
        {@render actions?.()}
      </div>
    </header>
    {@render children()}
  </div>
</div>
