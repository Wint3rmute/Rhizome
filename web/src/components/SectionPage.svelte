<script lang="ts">
  import type { Snippet } from "svelte";
  import { resolve } from "$app/paths";
  import PageShell from "./PageShell.svelte";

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

<PageShell {testid}>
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
</PageShell>
